const express = require('express');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const errorHandler = require('./middleware/errorHandler');
const compression = require('compression');

const app = express();

// Apply Gzip compression
app.use(compression());

// Trust proxy
app.set('trust proxy', 1);

// Security
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: false,
    frameguard: false,
  })
);

// ==================== CORS ====================

// CLIENT_URL accepts a comma-separated list of allowed origins.
// In production on Railway, set this to your Vercel URL(s), e.g.:
//   CLIENT_URL=https://oc-pro.vercel.app,https://oc-pro-git-main-yourteam.vercel.app
// Custom domains: https://www.axonmedacademy.com, etc.
const rawOrigins = process.env.CLIENT_URL || '';

const allowedOrigins = rawOrigins
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

// Development origins — always allowed outside production
if (process.env.NODE_ENV !== 'production') {
  [
    'http://localhost:3000',
    'http://localhost:5173',
    'http://localhost:8080',
    'http://localhost:8081'
  ].forEach(origin => {
    if (!allowedOrigins.includes(origin)) {
      allowedOrigins.push(origin);
    }
  });
}

console.log('[CORS] Allowed Origins:', allowedOrigins);

const corsOptions = {
  origin: (origin, callback) => {
    // Allow Postman, server-to-server, curl (no Origin header)
    if (!origin) {
      return callback(null, true);
    }

    // Exact match against configured origins
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    // Allow Capacitor/local origins for mobile apps
    if (origin === 'http://localhost' || origin === 'https://localhost' || origin.startsWith('capacitor://')) {
      return callback(null, true);
    }

    // Allow ALL *.vercel.app preview deployments (covers every PR deploy)
    if (/^https:\/\/[a-zA-Z0-9-]+-[a-zA-Z0-9]+-[a-zA-Z0-9]+\.vercel\.app$/.test(origin) ||
      /^https:\/\/[a-zA-Z0-9-]+\.vercel\.app$/.test(origin)) {
      return callback(null, true);
    }

    // Allow custom production domain and its subdomains
    if (/^https:\/\/(www\.)?axonmedacademy\.com$/.test(origin) ||
      /^https:\/\/[a-zA-Z0-9-]+\.axonmedacademy\.com$/.test(origin)) {
      return callback(null, true);
    }

    console.error(`[CORS] BLOCKED: ${origin}`);
    // Return false instead of throwing an error to avoid a 500 being returned by the error handler
    return callback(null, false);
  },

  credentials: true,

  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],

  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Range',
    'x-dev-user-email',
    'x-dev-user-role',
    'x-dev-user-name'
  ],

  exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'],

  optionsSuccessStatus: 200
};

app.use(cors(corsOptions));

// Pre-flight for every route
app.options(/.*/, cors(corsOptions));

// ==================== END CORS ====================

// Logger — 'combined' (Apache format) in production, 'dev' locally
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Body Parser
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({
  extended: true,
  limit: '10mb'
}));

// Cookies
app.use(cookieParser());

// Static Files — cache for 7 days in production, no-store in dev
app.use(
  '/uploads',
  express.static(path.join(__dirname, '../uploads'), {
    maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
    etag: true,
    lastModified: true,
    setHeaders(res) {
      if (process.env.NODE_ENV === 'production') {
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      }
    },
  })
);

// Rate Limit — key authenticated requests by user token/session so 200+ students
// sharing a single college/campus Wi-Fi NAT IP do not trigger shared-IP HTTP 429 throttling.
const jwt = require('jsonwebtoken');
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    try {
      const authHeader = req.headers.authorization;
      const rawToken =
        (authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null) ||
        req.cookies?.accessToken ||
        null;
      if (rawToken) {
        const decoded = jwt.decode(rawToken);
        if (decoded && decoded.id) {
          return `user:${decoded.id}`;
        }
      }
      if (req.cookies?.session) {
        return `sess:${String(req.cookies.session).slice(0, 24)}`;
      }
    } catch (_) {
      // Fallback to client IP below
    }
    return req.ip || 'unknown';
  },
  skip: (req) => {
    const url = req.originalUrl || req.url || '';
    return url.includes('/auth/login') || url.includes('/auth/register');
  },
  message: {
    success: false,
    message:
      'Too many requests from this IP. Please try again later.'
  }
});

app.use('/api', apiLimiter);

// Health Check
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'API is running',
    timestamp: new Date().toISOString()
  });
});

// Routes
const apiRouter = require('./routes');
app.use('/api/v1', apiRouter);

// Error Handler
app.use(errorHandler);

module.exports = app;