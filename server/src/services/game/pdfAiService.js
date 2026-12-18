const crypto = require('crypto');
const https = require('https');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { PDFParse } = require('pdf-parse');
const { getS3Client, getCloudflareConfig } = require('../../config/cloudflare');
const { cloudinary } = require('../../config/cloudinary');
const GameQuestion = require('../../models/game/GameQuestion');
const GamePdfExtraction = require('../../models/game/GamePdfExtraction');
const Program = require('../../models/Program');
const Quiz = require('../../models/Quiz');
const { getOrCreateGameConfig, ensureDefaultLevelsSeeded } = require('./gameEngineService');
const { getCreatorSnapshot, logGameAudit } = require('./gameAccess');

const TAMIL_REGEX = /[\u0B80-\u0BFF]/;
const LATIN_REGEX = /[A-Za-z]/;

function detectLanguage(text) {
  const s = String(text || '');
  const hasTamil = TAMIL_REGEX.test(s);
  const hasLatin = LATIN_REGEX.test(s);
  if (hasTamil && hasLatin) return 'bilingual';
  if (hasTamil) return 'ta';
  return 'en';
}

function isValidPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return false;
  return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

function streamToBuffer(readable) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    readable.on('data', (c) => chunks.push(c));
    readable.on('end', () => resolve(Buffer.concat(chunks)));
    readable.on('error', reject);
  });
}

function fetchHttpsBuffer(targetUrl, headers = {}, depth = 0) {
  if (depth > 4) return Promise.reject(new Error('Too many redirects downloading PDF'));
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    if (!['https:', 'http:'].includes(u.protocol)) {
      return reject(new Error('Unsupported PDF protocol'));
    }
    const req = https.get(targetUrl, { headers, timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(fetchHttpsBuffer(new URL(res.headers.location, targetUrl).toString(), headers, depth + 1));
      }
      if (res.statusCode >= 400) {
        return reject(new Error(`Failed to fetch PDF (HTTP ${res.statusCode})`));
      }
      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > 55 * 1024 * 1024) {
          req.destroy();
          reject(new Error('PDF exceeds maximum allowed 50MB size'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Timed out fetching PDF'));
    });
  });
}

/**
 * Resolves a stored Classroom attachment (R2 key or Cloudinary URL) into a validated PDF Buffer on the server.
 */
async function resolvePdfBuffer({ buffer, cloudflareKey, documentUrl }) {
  if (buffer) {
    if (!isValidPdfBuffer(buffer)) {
      throw new Error('Uploaded file is not a valid PDF document');
    }
    return buffer;
  }

  let r2Key = String(cloudflareKey || '').trim();
  const rawUrl = String(documentUrl || '').trim();

  if (!r2Key && rawUrl.includes('/r2-proxy')) {
    try {
      const parsed = new URL(rawUrl, 'https://placeholder.local');
      const k = parsed.searchParams.get('key');
      if (k) r2Key = k;
    } catch (_) {}
  }

  if (r2Key) {
    r2Key = decodeURIComponent(r2Key).replace(/^\/+/, '');
    try {
      const { CLOUDFLARE_R2_BUCKET } = getCloudflareConfig();
      const client = getS3Client();
      const resp = await client.send(new GetObjectCommand({
        Bucket: CLOUDFLARE_R2_BUCKET,
        Key: r2Key,
      }));
      const buf = await streamToBuffer(resp.Body);
      if (isValidPdfBuffer(buf)) return buf;
    } catch (r2Err) {
      console.warn('[PDF AI] R2 download failed, checking Cloudinary fallback:', r2Err.message);
    }
  }

  // Fallback for Cloudinary URLs
  let cloudTarget = rawUrl;
  if (cloudTarget.includes('/classrooms/files')) {
    try {
      const parsed = new URL(cloudTarget, 'https://placeholder.local');
      cloudTarget = parsed.searchParams.get('url') || parsed.searchParams.get('key') || cloudTarget;
    } catch (_) {}
  }

  if (cloudTarget.includes('res.cloudinary.com') || (!cloudTarget.startsWith('http') && r2Key)) {
    const cleanId = r2Key || cloudTarget;
    const cfg = cloudinary.config();
    const authHeader = cfg.api_key && cfg.api_secret
      ? { Authorization: 'Basic ' + Buffer.from(`${cfg.api_key}:${cfg.api_secret}`).toString('base64') }
      : {};
    if (cloudTarget.startsWith('https://')) {
      const buf = await fetchHttpsBuffer(cloudTarget, authHeader);
      if (isValidPdfBuffer(buf)) return buf;
    } else if (cleanId) {
      const signed = cloudinary.url(cleanId.replace(/\.pdf$/i, ''), {
        resource_type: 'image',
        format: 'pdf',
        sign_url: true,
        secure: true,
      });
      const buf = await fetchHttpsBuffer(signed, authHeader);
      if (isValidPdfBuffer(buf)) return buf;
    }
  }

  throw new Error('Could not load valid PDF content from academy storage');
}

function isRetryableAiError(error) {
  const msg = String(error?.message || '');
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('Service Unavailable') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ENOTFOUND')
  );
}

async function executeGeminiWithRetry(operation, label = 'Gemini AI', maxRetries = 3) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries || !isRetryableAiError(err)) break;
      const delay = Math.min(1000 * Math.pow(2, attempt), 10000) + Math.random() * 400;
      console.warn(`[${label}] Retry ${attempt + 1}/${maxRetries} after ${Math.round(delay)}ms: ${err.message}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastError;
}

function parseJsonResponseClean(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

/**
 * Extracts text per page using pdf-parse v2; uses Gemini Vision OCR on scanned/low-text pages cleanly.
 */
async function extractPagesAndChunks(pdfBuffer, genAI = null, maxPages = 30) {
  const parser = new PDFParse({ data: pdfBuffer });
  const pages = [];
  let ocrUsed = false;
  let ocrPages = 0;

  try {
    const parsed = await parser.getText();
    const rawPages = Array.isArray(parsed?.pages) ? parsed.pages : [];
    const totalCount = rawPages.length || 1;
    const bounded = rawPages.length > 0
      ? rawPages.slice(0, maxPages)
      : [{ num: 1, text: String(parsed?.text || '') }];

    for (const p of bounded) {
      const pageNum = p.num || pages.length + 1;
      let text = String(p.text || '').replace(/\r\n/g, '\n').trim();
      let method = text.length >= 60 ? 'pdf_text' : 'empty';

      // OCR fallback for scanned PDF pages (supports English & Tamil)
      if (text.length < 60 && genAI && ocrPages < 12) {
        try {
          const shot = await parser.getScreenshot({ partial: [pageNum], scale: 1.4 });
          const imgBuffer = shot?.pages?.[0]?.data;
          if (imgBuffer && Buffer.isBuffer(imgBuffer)) {
            const ocrModel = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
            const ocrRes = await executeGeminiWithRetry(() => ocrModel.generateContent([
              'Transcribe all readable educational text, headings, MCQs, answer keys, and Tamil/English content from this page verbatim. Output plain UTF-8 text only.',
              { inlineData: { mimeType: 'image/png', data: imgBuffer.toString('base64') } },
            ]), 'Gemini PDF OCR');
            const ocrText = String(ocrRes.response.text() || '').trim();
            if (ocrText.length >= 25) {
              text = ocrText;
              method = 'ocr_gemini';
              ocrUsed = true;
              ocrPages += 1;
            }
          }
        } catch (ocrErr) {
          console.warn(`[PDF OCR] Page ${pageNum} fallback failed:`, ocrErr.message);
        }
      }

      pages.push({
        pageNumber: pageNum,
        text,
        extractionMethod: method,
        charCount: text.length,
      });
    }

    // Build overlapping page chunks
    const chunks = [];
    const MAX_CHUNK_CHARS = 3200;
    const OVERLAP_CHARS = 280;
    let buf = '';
    let startPage = null;
    let endPage = null;

    for (const pg of pages) {
      if (!pg.text) continue;
      if (startPage === null) startPage = pg.pageNumber;
      const tagged = `\n[Page ${pg.pageNumber}]\n${pg.text}`;
      if (buf.length + tagged.length > MAX_CHUNK_CHARS && buf.length > 0) {
        chunks.push({
          chunkIndex: chunks.length,
          startPage,
          endPage: endPage || startPage,
          heading: buf.split('\n').find((l) => l.trim().length > 3)?.slice(0, 80) || '',
          text: buf.trim(),
        });
        const tail = buf.slice(-OVERLAP_CHARS);
        buf = `${tail}${tagged}`;
        startPage = pg.pageNumber;
        endPage = pg.pageNumber;
      } else {
        buf += tagged;
        endPage = pg.pageNumber;
      }
    }

    if (buf.trim().length > 40) {
      chunks.push({
        chunkIndex: chunks.length,
        startPage: startPage || 1,
        endPage: endPage || 1,
        heading: buf.split('\n').find((l) => l.trim().length > 3)?.slice(0, 80) || '',
        text: buf.trim(),
      });
    }

    const fullText = pages.map((p) => p.text).join('\n');
    return {
      totalPages: totalCount,
      pages,
      chunks,
      ocrUsed,
      ocrPages,
      languageDetected: detectLanguage(fullText),
    };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

function validateGeneratedCandidate(item, totalPages) {
  if (!item || typeof item !== 'object') return { ok: false, reason: 'Malformed object' };
  const questionText = String(item.questionText || item.text || '').trim();
  if (questionText.length < 8) return { ok: false, reason: 'Question too short' };

  const rawOptions = Array.isArray(item.options) ? item.options : [];
  if (rawOptions.length !== 4) return { ok: false, reason: 'Must have exactly 4 options' };

  const optionTexts = rawOptions.map((o) => (typeof o === 'string' ? o : String(o?.text || '')).trim());
  if (optionTexts.some((t) => !t)) return { ok: false, reason: 'Blank option' };

  const distinct = new Set(optionTexts.map((t) => t.toLowerCase()));
  if (distinct.size !== 4) return { ok: false, reason: 'Duplicate options' };

  const correctIdx = Number(item.correctOptionIndex);
  if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx > 3) {
    return { ok: false, reason: 'Invalid correctOptionIndex' };
  }

  const pageNum = Math.max(1, Math.min(totalPages || 999, Number(item.pageNumber || item.sourcePage) || 1));
  const explanation = String(item.explanation || '').trim();
  const quoteSnippet = String(item.quoteSnippet || item.quote || '').trim();
  const rawDiff = String(item.difficulty || 'beginner').toLowerCase();
  const diffMap = {
    easy: 'beginner',
    beginner: 'beginner',
    basic_applied: 'basic_applied',
    medium: 'intermediate',
    intermediate: 'intermediate',
    hard: 'advanced',
    advanced: 'advanced',
    expert: 'expert',
  };
  const difficulty = diffMap[rawDiff] || 'beginner';
  const defaultLvlByDiff = {
    beginner: 1,
    basic_applied: 11,
    intermediate: 21,
    advanced: 31,
    expert: 41,
  };
  const suggestedLevel = Math.max(1, Number(item.suggestedLevel) || defaultLvlByDiff[difficulty] || 1);

  return {
    ok: true,
    value: {
      questionText,
      optionTexts,
      correctIdx,
      explanation,
      quoteSnippet,
      pageNumber: pageNum,
      topic: String(item.topic || 'General').trim().slice(0, 100),
      difficulty,
      suggestedLevel,
      language: ['en', 'ta', 'bilingual'].includes(item.language)
        ? item.language
        : detectLanguage(`${questionText} ${optionTexts.join(' ')}`),
    },
  };
}

/**
 * Generates grounded candidate MCQs from a document chunk and runs a second verification pass.
 */
async function generateAndVerifyFromChunk({ genAI, chunk, courseTitle, targetLevelStart = 1, maxQuestions = 6 }) {
  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
  const genPrompt = `You are a medical & educational assessment author for "${courseTitle}".
Analyze the source excerpt below (marked with [Page N] headers). If the excerpt already contains MCQs with answer keys, extract and verify them. Otherwise create up to ${maxQuestions} multiple-choice questions STRICTLY supported ONLY by facts explicitly stated in the excerpt.

RULES:
- Every question MUST have exactly 4 distinct options and 1 unambiguously correct answer.
- Preserve Tamil and English script faithfully without translating away technical terminology.
- NEVER invent facts or outside medical claims not found in the excerpt. If insufficient material, return fewer questions or [].
- Include verbatim "quoteSnippet" from the excerpt proving the answer, plus "sourcePage" number matching the [Page N] marker.
- Difficulty mapping: "easy" (suggestedLevel ${targetLevelStart}-${targetLevelStart + 9}), "basic" (11-20), "medium" (21-30), "advanced" (31-40), "hard" (41-50).
- Return ONLY a JSON array:
[
  {
    "questionText": "...",
    "options": ["...", "...", "...", "..."],
    "correctOptionIndex": 0,
    "explanation": "Brief factual rationale quoting or referencing the source material",
    "topic": "Short topic label",
    "difficulty": "easy",
    "suggestedLevel": ${targetLevelStart},
    "language": "en",
    "sourcePage": ${chunk.startPage},
    "quoteSnippet": "Exact short sentence/phrase from excerpt"
  }
]

SOURCE EXCERPT (Pages ${chunk.startPage}-${chunk.endPage}):
${chunk.text}`;

  const genResp = await executeGeminiWithRetry(() => model.generateContent(genPrompt), 'Gemini Game MCQ Gen');
  const candidates = parseJsonResponseClean(genResp.response.text());
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  // Second verification pass: check entailment against chunk
  let verificationResults = [];
  try {
    const verifyPrompt = `You are a strict fact-checker. Verify each candidate question ONLY against the SOURCE EXCERPT below.
For each item index (0..N-1), check:
1. "supported": true ONLY if the facts and the indicated correct option are unambiguously supported by the excerpt (false if fabricated or contradicted).
2. "confidence": number 0.0 to 1.0.
3. "issue": short note if ambiguous/unverified, else "".

Return ONLY a JSON array of objects: [{"index":0,"supported":true,"confidence":0.95,"issue":""}]

CANDIDATES:
${JSON.stringify(candidates.map((c, idx) => ({
  index: idx,
  questionText: c.questionText,
  options: c.options,
  correctOptionIndex: c.correctOptionIndex,
  quoteSnippet: c.quoteSnippet,
})))}

SOURCE EXCERPT:
${chunk.text}`;

    const verResp = await executeGeminiWithRetry(() => model.generateContent(verifyPrompt), 'Gemini Game Verifier');
    const parsedVer = parseJsonResponseClean(verResp.response.text());
    if (Array.isArray(parsedVer)) verificationResults = parsedVer;
  } catch (verErr) {
    console.warn('[PDF AI] Second verification pass skipped, flagging candidates for manual review:', verErr.message);
  }

  return candidates.map((cand, idx) => {
    const ver = verificationResults.find((v) => v && v.index === idx);
    return {
      raw: cand,
      verification: ver || { supported: true, confidence: 0.65, issue: 'Requires staff review' },
    };
  });
}

/**
 * Runs a PDF extraction + AI generation background job end-to-end and updates status in MongoDB.
 */
async function executePdfExtractionJob(jobId, opts = {}) {
  const job = await GamePdfExtraction.findById(jobId);
  if (!job) throw new Error('Extraction job not found');

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    job.status = 'failed';
    job.error = 'GEMINI_API_KEY is not configured on the server';
    await job.save();
    throw new Error(job.error);
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const config = await getOrCreateGameConfig();
  const autoPublish = Boolean(config?.defaults?.aiAutoPublish);

  try {
    job.status = 'extracting';
    job.startedAt = new Date();
    job.progressPercent = 10;
    await job.save();

    const pdfBuffer = opts.buffer || await resolvePdfBuffer({
      cloudflareKey: job.cloudflareKey,
      documentUrl: job.documentUrl,
    });

    job.fileSizeBytes = pdfBuffer.length;
    job.fileHash = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

    const extracted = await extractPagesAndChunks(pdfBuffer, genAI, opts.maxPages || 30);
    job.pages = extracted.pages;
    job.chunks = extracted.chunks;
    job.ocrUsed = extracted.ocrUsed;
    job.languageDetected = extracted.languageDetected;
    job.stats.totalPages = extracted.totalPages;
    job.stats.ocrPages = extracted.ocrPages;
    job.stats.totalChunks = extracted.chunks.length;
    job.progressPercent = 35;

    if (extracted.chunks.length === 0) {
      job.status = 'failed';
      job.error = 'No readable text or OCR content could be extracted from this PDF.';
      await job.save();
      return job;
    }

    job.status = 'generating';
    await job.save();

    const [program, creatorUser] = await Promise.all([
      Program.findById(job.program).lean(),
      require('../../models/User').findById(job.startedBy).lean(),
    ]);
    const courseTitle = program?.title || 'Academy Course';
    const creatorSnapshot = getCreatorSnapshot(creatorUser || { fullName: 'Staff', role: 'admin', _id: job.startedBy });

    await Promise.all((job.targetGames || ['fruit_cutter', 'scoped_shooting']).map((g) => ensureDefaultLevelsSeeded(job.program, g, job.startedBy)));

    const maxChunks = Math.min(extracted.chunks.length, opts.maxChunks || 8);
    let savedCount = 0;
    let flaggedCount = 0;
    let dupCount = 0;
    let invalidCount = 0;
    let extractedCandidates = 0;
    let autoPublishedCount = 0;
    const savedIds = [];

    for (let i = 0; i < maxChunks; i++) {
      const chunk = extracted.chunks[i];
      let chunkItems = [];
      try {
        chunkItems = await generateAndVerifyFromChunk({
          genAI,
          chunk,
          courseTitle,
          targetLevelStart: job.targetLevelStart || 1,
          maxQuestions: opts.questionsPerChunk || 5,
        });
      } catch (chunkErr) {
        console.warn(`[PDF AI] Chunk ${chunk.chunkIndex} error:`, chunkErr.message);
        continue;
      }

      extractedCandidates += chunkItems.length;
      job.status = 'verifying';

      for (const entry of chunkItems) {
        const val = validateGeneratedCandidate(entry.raw, extracted.totalPages);
        if (!val.ok) {
          invalidCount += 1;
          continue;
        }
        const v = val.value;
        const hash = GameQuestion.computeContentHash(job.program, v.questionText);
        const dup = await GameQuestion.findOne({ contentHash: hash }).select('_id').lean();
        if (dup) {
          dupCount += 1;
          continue;
        }

        const confidence = Number(entry.verification?.confidence ?? 0.75);
        const supported = entry.verification?.supported !== false;
        if (!supported) {
          invalidCount += 1;
          continue;
        }

        const needsVerification = !v.quoteSnippet || confidence < 0.85 || Boolean(entry.verification?.issue);
        const finalStatus = autoPublish && !needsVerification ? 'published' : 'pending_review';
        if (needsVerification) flaggedCount += 1;
        if (finalStatus === 'published') autoPublishedCount += 1;

        const qDoc = await GameQuestion.create({
          program: job.program,
          courseName: courseTitle,
          classroom: job.classroom || null,
          topic: v.topic,
          language: v.language,
          difficulty: v.difficulty,
          suggestedLevel: v.suggestedLevel,
          allowedGames: job.targetGames?.length ? job.targetGames : ['fruit_cutter', 'scoped_shooting', 'community'],
          questionText: v.questionText,
          options: v.optionTexts.map((txt, idx) => ({
            optionId: `opt_${idx}`,
            text: txt,
            isCorrect: idx === v.correctIdx,
          })),
          explanation: v.explanation,
          source: {
            type: 'ai_pdf',
            documentId: job.announcementId ? String(job.announcementId) : String(job._id),
            documentTitle: job.documentTitle,
            documentUrl: job.documentUrl,
            cloudflareKey: job.cloudflareKey,
            classroomId: job.classroom || null,
            pageNumber: v.pageNumber,
            chunkIndex: chunk.chunkIndex,
            quoteSnippet: v.quoteSnippet.slice(0, 400),
            confidenceScore: confidence,
            needsVerification,
            referenceNote: entry.verification?.issue || '',
          },
          status: finalStatus,
          createdBy: job.startedBy,
          creatorSnapshot,
          aiJobId: job._id,
          contentHash: hash,
        });

        savedIds.push(qDoc._id);
        savedCount += 1;
      }

      job.progressPercent = Math.min(95, 35 + Math.round(((i + 1) / maxChunks) * 60));
      await job.save();
    }

    job.status = 'completed';
    job.progressPercent = 100;
    job.completedAt = new Date();
    job.generatedQuestionIds = savedIds;
    job.stats = {
      ...job.stats,
      extractedCandidates,
      savedQuestions: savedCount,
      flaggedForReview: flaggedCount,
      rejectedDuplicates: dupCount,
      rejectedInvalid: invalidCount,
      autoPublishedCount,
    };
    await job.save();
    return job;
  } catch (err) {
    job.status = 'failed';
    job.error = err.message || 'Extraction job failed';
    job.retryCount = (job.retryCount || 0) + 1;
    await job.save();
    throw err;
  }
}

/**
 * Imports verified 4-option MCQs from an existing Classroom Quiz into the Game Question Bank.
 * Never fabricates questions or blindly assumes option A is correct; unverified/mismatched items stay pending_review.
 */
async function importExistingQuizQuestions({ quizId, programId, subjectId = null, subjectName = '', classroomId, targetLevel = 1, distributeAcrossLevels = false, allowedGames = ['fruit_cutter', 'scoped_shooting', 'community'], autoApproveIfClean = false, user }) {
  const [quiz, program] = await Promise.all([
    Quiz.findById(quizId).lean(),
    Program.findById(programId).lean(),
  ]);
  if (!quiz) throw new Error('Source quiz not found');
  if (!program) throw new Error('Target course not found');
  const subjectRefVal = subjectId && subjectId !== 'general' && /^[0-9a-fA-F]{24}$/.test(String(subjectId))
    ? subjectId
    : null;

  const creatorSnapshot = getCreatorSnapshot(user);
  const questions = Array.isArray(quiz.questions) ? quiz.questions : [];
  let imported = 0;
  let skippedDuplicate = 0;
  let skippedInvalid = 0;
  let flaggedForReview = 0;
  const createdIds = [];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (q.type && q.type !== 'mcq') {
      skippedInvalid += 1;
      continue;
    }
    const opts = Array.isArray(q.options) ? q.options : [];
    const correctCount = opts.filter((o) => Boolean(o.isCorrect)).length;
    const text = String(q.text || '').trim();
    if (!text || opts.length !== 4 || correctCount !== 1 || opts.some((o) => !String(o.text || '').trim())) {
      skippedInvalid += 1;
      continue;
    }

    const hash = GameQuestion.computeContentHash(program._id, text);
    const exists = await GameQuestion.findOne({ contentHash: hash }).select('_id').lean();
    if (exists) {
      skippedDuplicate += 1;
      continue;
    }

    const lvl = distributeAcrossLevels
      ? Math.max(1, Number(targetLevel) + Math.floor(imported / 10))
      : Math.max(1, Number(targetLevel));

    const hasExplanation = Boolean(q.explanation && String(q.explanation).trim().length >= 5);
    const needsVerification = !hasExplanation;
    if (needsVerification) flaggedForReview += 1;

    const status = (autoApproveIfClean && !needsVerification) ? 'published' : 'pending_review';

    const doc = await GameQuestion.create({
      program: program._id,
      courseName: program.title,
      subjectRef: subjectRefVal,
      subject: String(subjectName || '').trim(),
      classroom: classroomId || quiz.classroom || null,
      topic: quiz.title?.slice(0, 80) || 'Existing Quiz',
      language: detectLanguage(`${text} ${opts.map((o) => o.text).join(' ')}`),
      difficulty: GameQuestion.difficultyForLevel(lvl),
      suggestedLevel: lvl,
      allowedGames,
      questionText: text,
      options: opts.map((o, idx) => ({
        optionId: `opt_${idx}`,
        text: String(o.text).trim(),
        isCorrect: Boolean(o.isCorrect),
      })),
      explanation: String(q.explanation || '').trim(),
      source: {
        type: 'existing_quiz',
        documentTitle: quiz.title,
        classroomId: classroomId || quiz.classroom || null,
        quizId: quiz._id,
        sourceQuestionId: String(q._id || i),
        needsVerification,
        referenceNote: needsVerification ? 'Missing explanation — verify answer key before publishing' : '',
      },
      status,
      createdBy: user._id,
      creatorSnapshot,
      contentHash: hash,
    });
    createdIds.push(doc._id);
    imported += 1;
  }

  await logGameAudit(user, {
    action: 'import_existing_quiz',
    targetType: 'Quiz',
    targetId: quiz._id,
    program: program._id,
    summary: `Imported ${imported} MCQs from "${quiz.title}" (${flaggedForReview} flagged, ${skippedDuplicate} dupes)`,
    metadata: { imported, flaggedForReview, skippedDuplicate, skippedInvalid },
  });

  return { imported, flaggedForReview, skippedDuplicate, skippedInvalid, createdIds };
}

module.exports = {
  detectLanguage,
  isValidPdfBuffer,
  resolvePdfBuffer,
  extractPagesAndChunks,
  validateGeneratedCandidate,
  executePdfExtractionJob,
  importExistingQuizQuestions,
};
