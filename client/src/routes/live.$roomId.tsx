import { createFileRoute, useNavigate, Navigate } from '@tanstack/react-router';
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Provider, useDispatch, useSelector } from 'react-redux';
import { toast } from 'sonner';
import { store } from '@/store';
import { useClassroomStore } from '@/lib/classroomStore';
import { playJoinSound, playHandSound } from '@/utils/sounds';
import { connectSocket, getSocket, disconnectSocket } from '@/services/socket';
import { api, joinMeetingByRoomId, heartbeatMeetingByRoomId, leaveMeetingByRoomId } from '@/lib/api';
import '@livekit/components-styles';
import '../index.css';
import {
  setStatus, addParticipant, removeParticipant, setParticipants,
  addToWaiting, removeFromWaiting, addMessage,
  resetMeeting, setRoomId, setScreenSharing, setRaisedHands,
  addRaisedHand, removeRaisedHand,
} from '@/store/slices/meetingSlice';
import { LiveKitRoom, RoomAudioRenderer, useLocalParticipant, useRoomContext } from '@livekit/components-react';
import { ConnectionState, ParticipantEvent, Track } from 'livekit-client';
import VideoGrid from '@/components/meeting/VideoGrid';
import ControlBar from '@/components/meeting/ControlBar';
import ChatPanel from '@/components/meeting/ChatPanel';
import ParticipantsPanel from '@/components/meeting/ParticipantsPanel';
import WaitingPanel from '@/components/meeting/WaitingPanel';

const LK_SERVER_URL = import.meta.env.VITE_LIVEKIT_URL || 'wss://axon-6ojdv3b4.livekit.cloud';

export const Route = createFileRoute('/live/$roomId')({
  component: LiveClassroomWrapper,
});

function LiveClassroomWrapper() {
  const { roomId } = Route.useParams();
  const { currentUser, authReady } = useClassroomStore();
  const [hasMounted, setHasMounted] = useState(false);

  useEffect(() => {
    setHasMounted(true);
  }, []);

  if (!hasMounted || !authReady) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '14px',
        background: '#06060E',
        color: '#fff',
        fontFamily: 'Plus Jakarta Sans, sans-serif',
      }}>
        <div style={{
          width: '40px',
          height: '40px',
          border: '3px solid rgba(124,58,237,0.3)',
          borderTopColor: '#7C3AED',
          borderRadius: '50%',
          animation: 'spin 0.9s linear infinite',
        }} />
        <p style={{ fontSize: '14px', color: 'rgba(255,255,255,0.75)', margin: 0 }}>
          Joining live classroom...
        </p>
      </div>
    );
  }

  if (!currentUser) {
    return <Navigate to="/login" search={{ redirect: `/live/${roomId}` }} />;
  }

  return (
    <Provider store={store}>
      <LiveClassroomRoom />
    </Provider>
  );
}

function LiveClassroomRoom() {
  const { roomId: routeRoomId } = Route.useParams();
  const navigate = useNavigate();
  const dispatch = useDispatch();

  const { currentUser: user, accessToken: token } = useClassroomStore();
  const { status, activePanel, raisedHands, participants } = useSelector((s: any) => s.meeting);

  if (!routeRoomId || routeRoomId === 'undefined' || routeRoomId === 'null') {
    return <Navigate to={user?.role === 'student' ? '/student/live' : '/admin/dashboard'} replace />;
  }

  // WebRTC getDisplayMedia Screen Share Polyfill for Capacitor Android App
  useEffect(() => {
    const isCapacitor = typeof window !== 'undefined' && (window as any).Capacitor;
    if (!isCapacitor) return;

    if (navigator.mediaDevices && !(navigator.mediaDevices as any).getDisplayMedia) {
      (navigator.mediaDevices as any).getDisplayMedia = async function () {
        let canvas = document.getElementById('native-screen-share-canvas') as HTMLCanvasElement;
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvas.id = 'native-screen-share-canvas';
          canvas.width = 1920;
          canvas.height = 1080;
          canvas.style.display = 'none';
          document.body.appendChild(canvas);
        }
        const ctx = canvas.getContext('2d');
        let lastLoadedImg: HTMLImageElement | null = null;

        const { registerPlugin } = await import('@capacitor/core');
        const ScreenShare = registerPlugin<any>('ScreenSharePlugin');

        let latestBase64: string | null = null;
        let isDecoding = false;

        const frameListener = (event: any) => {
          if (event && event.base64) {
            latestBase64 = event.base64;
          }
        };

        const tickInterval = setInterval(async () => {
          if (!latestBase64 || isDecoding) {
            if (ctx && lastLoadedImg) {
              ctx.drawImage(lastLoadedImg, 0, 0);
            }
            return;
          }

          const base64ToDecode = latestBase64;
          latestBase64 = null;
          isDecoding = true;

          try {
            const binaryString = atob(base64ToDecode);
            const len = binaryString.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
              bytes[i] = binaryString.charCodeAt(i);
            }
            const blob = new Blob([bytes], { type: 'image/jpeg' });
            const bitmap = await createImageBitmap(blob);
            if (lastLoadedImg && (lastLoadedImg as any).close) {
              try { (lastLoadedImg as any).close(); } catch {}
            }
            lastLoadedImg = bitmap as any;
            if (ctx) {
              if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
                canvas.width = bitmap.width;
                canvas.height = bitmap.height;
              }
              ctx.drawImage(bitmap, 0, 0);
            }
          } catch (e) {
            console.error('[ScreenShare] Error decoding frame in background:', e);
          } finally {
            isDecoding = false;
          }
        }, 120);

        await ScreenShare.startScreenShare();

        let silentAudio = document.getElementById('silent-background-audio') as HTMLAudioElement;
        if (!silentAudio) {
          silentAudio = document.createElement('audio');
          silentAudio.id = 'silent-background-audio';
          silentAudio.loop = true;
          silentAudio.src = 'data:audio/wav;base64,UklGRjIAAABXQVZFZm10IBIAAAABAAEAQB8AAEAfAAABAAgAAABmYWN0BAAAAAAAAABkYXRhAAAAAA==';
          silentAudio.style.display = 'none';
          document.body.appendChild(silentAudio);
        }
        silentAudio.play().catch((err) => {
          console.warn('[ScreenShare] Could not auto-play silent audio keep-alive:', err);
        });

        const listener = await ScreenShare.addListener('onFrame', frameListener);
        const stopListener = await ScreenShare.addListener('onStop', async () => {
          if (lkActionsRef.current && isScreenSharingRef.current) {
            await lkActionsRef.current.toggleScreen();
          }
        });

        const stream = (canvas as any).captureStream(15);
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.contentHint = 'detail';
        }

        const originalStop = videoTrack.stop.bind(videoTrack);
        videoTrack.stop = () => {
          clearInterval(tickInterval);
          originalStop();
          listener.remove();
          if (stopListener) stopListener.remove();
          ScreenShare.stopScreenShare().catch(console.error);
          if (canvas.parentNode) canvas.parentNode.removeChild(canvas);

          const silentAudioEl = document.getElementById('silent-background-audio') as HTMLAudioElement;
          if (silentAudioEl) {
            try {
              silentAudioEl.pause();
              silentAudioEl.remove();
            } catch {}
          }
        };

        return stream;
      };
    }
  }, []);

  // Manage body class for scoped meeting styles
  useEffect(() => {
    document.body.classList.add('in-meeting');
    document.documentElement.classList.add('in-meeting');
    return () => {
      document.body.classList.remove('in-meeting');
      document.documentElement.classList.remove('in-meeting');
    };
  }, []);

  const isStaff = ['admin', 'superadmin', 'faculty', 'staff'].includes(user?.role || '');
  const isCapacitor = typeof window !== 'undefined' && Boolean((window as any).Capacitor);
  const canScreenShare = isCapacitor || (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );

  const [liveRoomId, setLiveRoomId] = useState<string | null>(routeRoomId);
  const roomIdRef = useRef<string | null>(routeRoomId);
  const [lkToken, setLkToken] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string>('');
  const [canSpeak, setCanSpeak] = useState<boolean>(isStaff);
  const [showExitConfirm, setShowExitConfirm] = useState(false);

  // Intercept Android hardware back button & browser back swipe before leaving live class
  useEffect(() => {
    if (status !== 'live') return;

    let capacitorListener: any = null;
    import('@capacitor/app').then(({ App }) => {
      App.addListener('backButton', () => {
        setShowExitConfirm(true);
      }).then((l) => { capacitorListener = l; });
    }).catch(() => {});

    const handlePopState = (e: PopStateEvent) => {
      e.preventDefault();
      window.history.pushState(null, '', window.location.href);
      setShowExitConfirm(true);
    };

    window.history.pushState(null, '', window.location.href);
    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (capacitorListener && capacitorListener.remove) {
        capacitorListener.remove().catch(() => {});
      }
    };
  }, [status]);

  // REST API attendance tracking & heartbeat
  useEffect(() => {
    if (status !== 'live' || !liveRoomId || liveRoomId === 'new') return;

    const recordJoin = async () => {
      try {
        await joinMeetingByRoomId(liveRoomId);
      } catch (err) {
        console.warn('Attendance join notice:', err);
      }
    };
    void recordJoin();

    const heartbeatInterval = setInterval(async () => {
      try {
        await heartbeatMeetingByRoomId(liveRoomId);
      } catch (err) {
        console.warn('Attendance heartbeat warning:', err);
      }
    }, 30000);

    return () => {
      clearInterval(heartbeatInterval);
      void leaveMeetingByRoomId(liveRoomId).catch(() => {});
    };
  }, [status, liveRoomId]);

  // Media UI state (actual state synced from LiveKit in _MediaControllerSync)
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(false);

  const roomOptions = useMemo(() => ({
    adaptiveStream: { pixelDensity: 'screen' as const },
    dynacast: true,
    audioCaptureDefaults: {
      autoGainControl: !isStaff,
      echoCancellation: true,
      noiseSuppression: true,
    },
    publishDefaults: {
      audioBitrate: isStaff ? 96000 : 32000,
      dtx: !isStaff,
      simulcast: true,
      screenShareEncoding: {
        maxBitrate: 3000000,
        maxFramerate: 30,
      },
    },
  }), [isStaff]);

  const [isScreenSharingState, setIsScreenSharingState] = useState(false);
  const isScreenSharingRef = useRef(false);
  useEffect(() => {
    isScreenSharingRef.current = isScreenSharingState;
  }, [isScreenSharingState]);

  const lkActionsRef = useRef<{
    toggleAudio: () => Promise<void>;
    toggleVideo: () => Promise<void>;
    toggleScreen: () => Promise<void>;
  } | null>(null);

  const [elapsed, setElapsed] = useState(0);
  const timerRef = useRef<any>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [joinRequests, setJoinRequests] = useState<any[]>([]);

  const startTimer = useCallback(() => {
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => setElapsed((e) => e + 1), 1000);
  }, []);

  useEffect(() => {
    roomIdRef.current = liveRoomId;
  }, [liveRoomId]);

  // Fetch LiveKit Token & verify enrollment/session
  const fetchLiveKitToken = useCallback(async (roomIdentifier: string) => {
    try {
      const data = await api.get(`/livekit/get-token?room=${encodeURIComponent(roomIdentifier)}`);
      if (!data?.token) {
        throw new Error('Could not initialize streaming session.');
      }
      if (data.roomName && data.roomName !== liveRoomId) {
        setLiveRoomId(data.roomName);
        roomIdRef.current = data.roomName;
        dispatch(setRoomId(data.roomName));
      }
      if (typeof data.canPublish === 'boolean') {
        setCanSpeak(Boolean(isStaff || data.canPublish));
      }
      setLkToken(data.token);
      setRoomError('');
    } catch (err: any) {
      console.error('LK Token fetch error:', err);
      setRoomError(err?.message || 'Unable to connect to the live class room.');
      dispatch(setStatus('error'));
    }
  }, [dispatch, isStaff, liveRoomId]);

  useEffect(() => {
    let mounted = true;
    let socket: any;
    let cancelled = false;

    const run = async () => {
      // First verify access & canonical roomId with backend REST API
      let canonicalRoom = routeRoomId;
      try {
        const joinRes = await joinMeetingByRoomId(routeRoomId);
        if (!mounted || cancelled) return;
        const resolved = joinRes?.meeting?.roomId || routeRoomId;
        canonicalRoom = resolved;
        setLiveRoomId(resolved);
        roomIdRef.current = resolved;
        dispatch(setRoomId(resolved));
      } catch (err: any) {
        if (!mounted || cancelled) return;
        const msg = err?.message || 'Unable to verify your enrollment for this live class.';
        setRoomError(msg);
        dispatch(setStatus('error'));
        return;
      }

      socket = connectSocket({ token: token || undefined });

      socket.on('connect_error', (err: any) => {
        console.warn('[Socket] Temporary connection error:', err?.message || err);
      });

      socket.on('host-reconnecting', ({ gracePeriodSec }: any) => {
        if (!mounted) return;
        dispatch(addMessage({
          senderId: '__system__',
          senderName: 'System',
          message: `Instructor reconnecting (grace period ${gracePeriodSec}s)...`,
          timestamp: Date.now(),
          _system: true,
        }));
      });

      socket.on('host-reconnected', () => {
        if (!mounted) return;
        dispatch(addMessage({
          senderId: '__system__',
          senderName: 'System',
          message: 'Instructor reconnected.',
          timestamp: Date.now(),
          _system: true,
        }));
      });

      socket.on('admitted', ({ roomId: admittedRoomId, existingParticipants }: any) => {
        if (!mounted) return;
        if (Array.isArray(existingParticipants)) {
          dispatch(setParticipants(existingParticipants));
        }
        socket.emit('join-room', { roomId: admittedRoomId }, (res: any) => {
          if (!mounted) return;
          if (res?.error) {
            setRoomError(res.error);
            dispatch(setStatus('error'));
            return;
          }
          dispatch(setStatus('live'));
          if (Array.isArray(res?.existingParticipants)) {
            dispatch(setParticipants(res.existingParticipants));
          }
          if (res?.raisedHands) dispatch(setRaisedHands(res.raisedHands));
          startTimer();
          void fetchLiveKitToken(admittedRoomId);
        });
      });

      socket.on('rejected', () => {
        if (mounted) dispatch(setStatus('rejected'));
      });

      socket.on('room-participants-sync', ({ participants: synced }: any) => {
        if (!mounted || !Array.isArray(synced)) return;
        dispatch(setParticipants(synced));
      });

      socket.on('user-joined', ({ socketId, userId, name, role, silent }: any) => {
        if (!mounted) return;
        dispatch(addParticipant({ socketId, userId, name, role }));
        if (!silent) {
          dispatch(addMessage({
            senderId: '__system__',
            senderName: 'System',
            message: `${name} joined the class`,
            timestamp: Date.now(),
            _system: true,
          }));
        }
      });

      socket.on('join-request', ({ socketId, name }: any) => {
        if (!mounted) return;
        dispatch(addToWaiting({ socketId, name }));
        setJoinRequests((prev) => [...prev, { socketId, name, id: Date.now() }]);
        if (isStaff) playJoinSound();
      });

      socket.on('user-left', ({ socketId, name, silent }: any) => {
        if (!mounted) return;
        dispatch(removeParticipant(socketId));
        dispatch(removeFromWaiting(socketId));
        dispatch(removeRaisedHand(socketId));
        if (name && !silent) {
          dispatch(addMessage({
            senderId: '__system__',
            senderName: 'System',
            message: `${name} left the class`,
            timestamp: Date.now(),
            _system: true,
          }));
        }
      });

      socket.on('speaker-permission-changed', ({ userId: targetUserId, canPublish }: any) => {
        if (!mounted) return;
        if (String(targetUserId) === String(user?.id)) {
          const allowed = Boolean(canPublish || isStaff);
          setCanSpeak(allowed);
          if (allowed) {
            toast.success('Instructor allowed you to speak. You can turn on your microphone.');
          } else {
            toast.info('Your microphone permission was muted by instructor.');
          }
        }
      });

      socket.on('meeting-ended', () => {
        if (mounted) dispatch(setStatus('ended'));
      });

      socket.on('kicked', () => {
        if (!mounted) return;
        dispatch(resetMeeting());
        navigate({ to: user?.role === 'student' ? '/student/live' : '/admin/dashboard' });
      });

      socket.on('new-message', (msg: any) => {
        if (mounted) dispatch(addMessage(msg));
      });

      socket.on('hand-raised', (data: any) => {
        if (mounted) {
          dispatch(addRaisedHand(data));
          if (isStaff) playHandSound();
        }
      });

      socket.on('hand-lowered', (data: any) => {
        if (mounted) dispatch(removeRaisedHand(data?.socketId || data));
      });

      const onConnect = () => {
        if (!mounted) return;
        if (isStaff) {
          socket.emit('staff-create-room', { roomId: canonicalRoom }, (res: any) => {
            if (!mounted) return;
            if (res?.error) {
              setRoomError(res.error);
              dispatch(setStatus('error'));
              return;
            }
            const resolvedRoomId = res?.roomId || canonicalRoom;
            setLiveRoomId(resolvedRoomId);
            roomIdRef.current = resolvedRoomId;
            dispatch(setRoomId(resolvedRoomId));
            dispatch(setStatus('live'));
            if (Array.isArray(res?.participants)) {
              dispatch(setParticipants(res.participants));
            }
            if (res?.raisedHands) dispatch(setRaisedHands(res.raisedHands));
            startTimer();
            void fetchLiveKitToken(resolvedRoomId);
          });
        } else {
          dispatch(setStatus('waiting'));
          socket.emit('student-request-join', { roomId: canonicalRoom }, (res: any) => {
            if (!mounted) return;
            if (res?.error) {
              setRoomError(res.error);
              dispatch(setStatus('error'));
            }
          });
        }
      };

      if (socket.connected) onConnect();
      else socket.once('connect', onConnect);
    };

    void run();

    return () => {
      mounted = false;
      cancelled = true;
      clearInterval(timerRef.current);
      const s = getSocket();
      if (s) {
        const r = roomIdRef.current;
        if (r) s.emit('leave-room', { roomId: r });
        disconnectSocket();
      }
      dispatch(resetMeeting());
    };
  }, [routeRoomId, token, user?.id, user?.role, isStaff, startTimer, dispatch, navigate, fetchLiveKitToken]);

  const getRoomId = () => liveRoomId || routeRoomId;
  const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const displayRoomId = liveRoomId && liveRoomId !== 'new' ? liveRoomId : routeRoomId;
  const dashboardRoute = user?.role === 'student' ? '/student/live' : '/admin/dashboard';

  const handleLeaveRoom = useCallback(() => {
    const roomId = getRoomId();
    const s = getSocket();
    s?.emit('leave-room', { roomId });
    if (roomId) void leaveMeetingByRoomId(roomId).catch(() => {});
    disconnectSocket();
    dispatch(resetMeeting());
    navigate({ to: dashboardRoute });
  }, [dispatch, navigate, dashboardRoute, liveRoomId, routeRoomId]);

  const handleEndClass = useCallback(() => {
    const roomId = getRoomId();
    const s = getSocket();
    if (isStaff) s?.emit('end-meeting', { roomId });
    else s?.emit('leave-room', { roomId });
    if (roomId) void leaveMeetingByRoomId(roomId).catch(() => {});
    disconnectSocket();
    dispatch(resetMeeting());
    navigate({ to: dashboardRoute });
  }, [isStaff, dispatch, navigate, dashboardRoute, liveRoomId, routeRoomId]);

  const handleControlEndClick = useCallback(() => {
    if (isStaff) {
      setShowExitConfirm(true);
    } else {
      handleLeaveRoom();
    }
  }, [isStaff, handleLeaveRoom]);

  // Do NOT end the class on transient LiveKit WebRTC disconnects!
  const handleLkDisconnected = useCallback(() => {
    setIsScreenSharingState(false);
    dispatch(setScreenSharing(false));
  }, [dispatch]);

  const handleLkError = useCallback((err: Error) => {
    console.warn('[LiveKit Room Warning]', err?.message || err);
  }, []);

  const handleMediaDeviceFailure = useCallback((failure?: any) => {
    console.warn('[Media Device Warning]', failure);
  }, []);

  const copyLink = () => {
    const roomId = getRoomId();
    if (!roomId) return;
    navigator.clipboard.writeText(`${window.location.origin}/live/${roomId}`).then(() => {
      setLinkCopied(true);
      toast.success('Class joining link copied!');
      setTimeout(() => setLinkCopied(false), 2500);
    }).catch(() => {});
  };

  const dismissRequest = (id: number) => setJoinRequests((prev) => prev.filter((r) => r.id !== id));

  const admitFromToast = (req: any) => {
    getSocket()?.emit('admit-student', { roomId: getRoomId(), targetSocketId: req.socketId });
    dispatch(removeFromWaiting(req.socketId));
    dismissRequest(req.id);
  };

  const rejectFromToast = (req: any) => {
    getSocket()?.emit('reject-student', { roomId: getRoomId(), targetSocketId: req.socketId });
    dispatch(removeFromWaiting(req.socketId));
    dismissRequest(req.id);
  };

  if (status === 'waiting') {
    return (
      <div style={{ height: '100vh', background: 'radial-gradient(ellipse 80% 60% at 50% 0%, rgba(124,58,237,0.3), transparent), #070412', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '20px', fontFamily: 'Plus Jakarta Sans, sans-serif', padding: '20px', textAlign: 'center' }}>
        <div style={{ width: '40px', height: '40px', border: '3px solid rgba(124,58,237,0.3)', borderTopColor: '#7C3AED', borderRadius: '50%', animation: 'spin 0.9s linear infinite' }} />
        <h2 style={{ color: '#fff', fontSize: '22px', fontWeight: '700', margin: 0 }}>Connecting to Live Class...</h2>
        <button onClick={() => navigate({ to: dashboardRoute })} style={{ background: 'none', border: '1px solid rgba(255,255,255,0.15)', color: 'rgba(255,255,255,0.65)', borderRadius: '8px', padding: '8px 20px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px' }}>Cancel</button>
      </div>
    );
  }

  if (status === 'rejected') {
    return (
      <div style={{ height: '100vh', background: '#070412', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '20px', fontFamily: 'Plus Jakarta Sans, sans-serif', padding: '20px', textAlign: 'center' }}>
        <div style={{ fontSize: '56px' }}>🚫</div>
        <h2 style={{ color: '#fff', fontSize: '24px', fontWeight: '700' }}>Entry Declined</h2>
        <button className="btn-primary" onClick={() => navigate({ to: dashboardRoute })}>Return to Classes</button>
      </div>
    );
  }

  if (status === 'ended') {
    return (
      <div style={{ height: '100vh', background: '#070412', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '20px', fontFamily: 'Plus Jakarta Sans, sans-serif', padding: '20px', textAlign: 'center' }}>
        <div style={{ fontSize: '56px' }}>🎓</div>
        <h2 style={{ color: '#fff', fontSize: '24px', fontWeight: '700' }}>Live Class Ended</h2>
        <button className="btn-primary" onClick={() => navigate({ to: dashboardRoute })}>Return to Classes</button>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div style={{ height: '100vh', background: '#070412', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '16px', fontFamily: 'Plus Jakarta Sans, sans-serif', padding: '24px', textAlign: 'center' }}>
        <div style={{ fontSize: '48px' }}>⚠️</div>
        <h2 style={{ color: '#fff', fontSize: '22px', fontWeight: '700', margin: 0 }}>Unable to Join Class</h2>
        <p style={{ color: 'rgba(255,255,255,0.72)', fontSize: '14px', maxWidth: '440px', margin: 0 }}>
          {roomError || 'Could not establish a connection to this live session.'}
        </p>
        <div style={{ display: 'flex', gap: '12px', marginTop: '8px' }}>
          <button
            className="btn-primary"
            onClick={() => window.location.reload()}
          >
            Try Again
          </button>
          <button
            onClick={() => navigate({ to: dashboardRoute })}
            style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', borderRadius: '10px', padding: '10px 18px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '14px', fontWeight: '600' }}
          >
            Back to Classes
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="meeting-layout animate-in">
      {/* ── Row 1: Header ── */}
      <div className="meeting-header">
        <div className="meeting-header-left">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#fff', flexShrink: 0 }}>
            <div style={{ width: '28px', height: '28px', borderRadius: '7px', background: 'linear-gradient(135deg, #7C3AED, #A855F7)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 10l4.553-2.069A1 1 0 0121 8.82v6.362a1 1 0 01-1.447.894L15 14M3 8a2 2 0 012-2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8z" /></svg></div>
            <span className="logo-text" style={{ fontWeight: '800', fontSize: '14px' }}>Axon Live</span>
          </div>
          <div style={{ width: '1px', height: '20px', background: 'var(--border)', flexShrink: 0 }} />
          {displayRoomId && <div className="room-code-badge">{displayRoomId}</div>}
          {status === 'live' && <div className="live-badge"><div className="live-dot" /><span className="live-label">Live</span></div>}
        </div>
        <div className="meeting-header-right">
          <div className="timer-badge">{fmt(elapsed)}</div>
          {isStaff && displayRoomId && (
            <button onClick={copyLink} style={{ display: 'flex', alignItems: 'center', gap: '6px', background: linkCopied ? 'rgba(0,214,143,0.15)' : 'rgba(124,58,237,0.15)', border: `1px solid ${linkCopied ? 'rgba(0,214,143,0.3)' : 'var(--border)'}`, borderRadius: '8px', padding: '6px 12px', color: linkCopied ? 'var(--green)' : 'var(--secondary)', cursor: 'pointer', fontSize: '13px', fontWeight: '600', flexShrink: 0 }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
              <span className="share-btn-text">{linkCopied ? 'Copied!' : 'Share Link'}</span>
            </button>
          )}
          <div className="user-avatar-container" style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border-light)', borderRadius: '99px', padding: '4px 10px 4px 4px', flexShrink: 0 }}>
            <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: 'linear-gradient(135deg,#7C3AED,#E879F9)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: '700', color: '#fff' }}>{user?.name?.charAt(0)?.toUpperCase()}</div>
            <span className="user-name-text" style={{ fontSize: '12px', fontWeight: '600', color: '#fff', maxWidth: '80px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user?.name}</span>
          </div>
        </div>
      </div>

      {/* ── Row 2: LiveKit Room ── */}
      {lkToken ? (
        <LiveKitRoom
          serverUrl={LK_SERVER_URL}
          token={lkToken}
          connect={true}
          audio={false}
          video={false}
          screen={false}
          onDisconnected={handleLkDisconnected}
          onError={handleLkError}
          onMediaDeviceFailure={handleMediaDeviceFailure}
          options={roomOptions}
          style={{ display: 'flex', minHeight: 0, overflow: 'hidden' }}
        >
          {/* Ensures all active remote audio tracks (voice + shared audio) play smoothly even when camera is off */}
          <RoomAudioRenderer />

          <div className="meeting-main animate-in" style={{ flex: 1, minHeight: 0 }}>
            <VideoGrid />
            {activePanel === 'chat' && <ChatPanel roomId={getRoomId()} />}
            {activePanel === 'participants' && <ParticipantsPanel localUser={user} roomId={getRoomId()} />}
            {activePanel === 'waiting' && isStaff && <WaitingPanel roomId={getRoomId()} />}
          </div>

          <_MediaControllerSync
            roomId={getRoomId()}
            isStaff={isStaff}
            canSpeak={canSpeak}
            canScreenShare={canScreenShare}
            onSyncActions={(actions) => { lkActionsRef.current = actions; }}
            onToggleAudio={setAudioEnabled}
            onToggleVideo={setVideoEnabled}
            onToggleScreen={(active) => {
              setIsScreenSharingState(active);
              dispatch(setScreenSharing(active));
            }}
            onCanSpeakChange={setCanSpeak}
          />
        </LiveKitRoom>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#030108', minHeight: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
            <div style={{ width: '40px', height: '40px', border: '3px solid rgba(124,58,237,0.3)', borderTopColor: '#7C3AED', borderRadius: '50%', animation: 'spin 0.9s linear infinite' }} />
            <span style={{ color: 'rgba(255,255,255,0.55)', fontSize: '14px', fontWeight: '600' }}>Connecting broadcast stream…</span>
          </div>
        </div>
      )}

      {/* ── Row 3: Control bar ── */}
      <ControlBar
        audioEnabled={audioEnabled}
        videoEnabled={videoEnabled}
        isScreenSharing={isScreenSharingState}
        canPublish={canSpeak}
        canScreenShare={canScreenShare}
        viewerCount={participants?.length || 0}
        onToggleAudio={() => {
          if (lkActionsRef.current) void lkActionsRef.current.toggleAudio();
          else toast.info('Connecting media controls, please wait...');
        }}
        onToggleVideo={() => {
          if (lkActionsRef.current) void lkActionsRef.current.toggleVideo();
          else toast.info('Connecting media controls, please wait...');
        }}
        onScreenShare={() => {
          if (lkActionsRef.current) void lkActionsRef.current.toggleScreen();
          else toast.info('Connecting media controls, please wait...');
        }}
        onRaiseHand={() => {
          const socket = getSocket();
          const localHandRaised = raisedHands.some((h: any) => h.socketId === socket?.id || h.userId === user?.id);
          if (localHandRaised) {
            socket?.emit('lower-hand', { roomId: getRoomId(), targetSocketId: socket?.id });
          } else {
            socket?.emit('raise-hand', { roomId: getRoomId() });
          }
        }}
        onEnd={handleControlEndClick}
        isStaff={isStaff}
      />

      {/* ── Join Request Toasts (staff) ── */}
      <div style={{ position: 'fixed', top: '72px', right: '20px', display: 'flex', flexDirection: 'column', gap: '10px', zIndex: 9999 }}>
        {joinRequests.map((req) => (
          <div key={req.id} className="request-popup animate-in">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: 'linear-gradient(135deg,#7C3AED,#E879F9)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '700', color: '#fff' }}>
                {req.name.charAt(0).toUpperCase()}
              </div>
              <div><p style={{ color: '#fff', fontWeight: '700', fontSize: '14px', margin: 0 }}>{req.name}</p></div>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button onClick={() => admitFromToast(req)} style={{ flex: 1, background: 'var(--green)', border: 'none', borderRadius: '8px', padding: '9px', color: '#fff', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}>✓ Admit</button>
              <button onClick={() => rejectFromToast(req)} style={{ flex: 1, background: 'rgba(255,74,106,0.15)', border: '1px solid rgba(255,74,106,0.35)', borderRadius: '8px', padding: '9px', color: 'var(--red)', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}>✗ Deny</button>
              <button onClick={() => dismissRequest(req.id)} style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid var(--border-light)', borderRadius: '8px', width: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'var(--text-muted)' }}>X</button>
            </div>
          </div>
        ))}
      </div>

      {/* ── Leave / End Class Confirmation Modal ── */}
      {showExitConfirm && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 99999,
          background: 'rgba(0, 0, 0, 0.8)', backdropFilter: 'blur(8px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
        }}>
          <div className="animate-in" style={{
            background: '#130B29', border: '1px solid rgba(255, 74, 106, 0.4)',
            borderRadius: '24px', padding: '28px 24px', maxWidth: '400px', width: '100%',
            textAlign: 'center', boxShadow: '0 20px 50px rgba(0, 0, 0, 0.9)',
          }}>
            <div style={{ fontSize: '40px', marginBottom: '10px' }}>⚠️</div>
            <h3 style={{ color: '#fff', fontSize: '19px', fontWeight: '700', margin: '0 0 8px', fontFamily: 'Plus Jakarta Sans, sans-serif' }}>
              {isStaff ? 'Leave or End Live Class?' : 'Leave Live Class?'}
            </h3>
            <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: '13px', margin: '0 0 22px', lineHeight: 1.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }}>
              {isStaff
                ? 'Choose "End Class for Everyone" to finish the session, or "Leave Only" if you want to step out briefly.'
                : 'Are you sure you want to leave this class session?'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {isStaff && (
                <button
                  onClick={() => {
                    setShowExitConfirm(false);
                    handleEndClass();
                  }}
                  style={{
                    width: '100%', padding: '12px', borderRadius: '12px',
                    background: 'linear-gradient(135deg, #FF4A6A, #E11D48)', border: 'none',
                    color: '#fff', fontWeight: '700', fontSize: '14px', cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  End Class for Everyone
                </button>
              )}
              <button
                onClick={() => {
                  setShowExitConfirm(false);
                  handleLeaveRoom();
                }}
                style={{
                  width: '100%', padding: '12px', borderRadius: '12px',
                  background: isStaff ? 'rgba(255,255,255,0.1)' : 'linear-gradient(135deg, #FF4A6A, #E11D48)',
                  border: isStaff ? '1px solid rgba(255,255,255,0.2)' : 'none',
                  color: '#fff', fontWeight: '700', fontSize: '14px', cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                {isStaff ? 'Leave Room Only' : 'Yes, Leave Class'}
              </button>
              <button
                onClick={() => setShowExitConfirm(false)}
                style={{
                  width: '100%', padding: '12px', borderRadius: '12px',
                  background: 'transparent', border: '1px solid rgba(255,255,255,0.15)',
                  color: 'rgba(255,255,255,0.8)', fontWeight: '600', fontSize: '14px', cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                Stay in Class
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * _MediaControllerSync — lives INSIDE <LiveKitRoom> to access LiveKit room/participant APIs cleanly.
 * Uses LiveKit's localParticipant track flags as the single source of truth so UI and hardware stay in sync.
 */
function _MediaControllerSync({
  roomId,
  isStaff,
  canSpeak,
  canScreenShare,
  onSyncActions,
  onToggleAudio,
  onToggleVideo,
  onToggleScreen,
  onCanSpeakChange,
}: {
  roomId: string;
  isStaff: boolean;
  canSpeak: boolean;
  canScreenShare: boolean;
  onSyncActions: (a: { toggleAudio: () => Promise<void>; toggleVideo: () => Promise<void>; toggleScreen: () => Promise<void> }) => void;
  onToggleAudio: (v: boolean) => void;
  onToggleVideo: (v: boolean) => void;
  onToggleScreen: (v: boolean) => void;
  onCanSpeakChange: (v: boolean) => void;
}) {
  const room = useRoomContext();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } = useLocalParticipant();
  const autoMicAttemptedRef = useRef(false);

  // Sync LiveKit participant states -> parent React state cleanly (one-way)
  useEffect(() => {
    onToggleAudio(Boolean(isMicrophoneEnabled));
  }, [isMicrophoneEnabled, onToggleAudio]);

  useEffect(() => {
    onToggleVideo(Boolean(isCameraEnabled));
  }, [isCameraEnabled, onToggleVideo]);

  useEffect(() => {
    onToggleScreen(Boolean(isScreenShareEnabled));
  }, [isScreenShareEnabled, onToggleScreen]);

  // Listen to dynamic LiveKit permission updates (when host promotes/mutes a student speaker)
  useEffect(() => {
    if (!localParticipant) return;
    const handlePermissions = () => {
      const canPub = localParticipant.permissions?.canPublish;
      if (typeof canPub === 'boolean') {
        onCanSpeakChange(Boolean(isStaff || canPub));
        if (!canPub && !isStaff) {
          localParticipant.setMicrophoneEnabled(false).catch(() => {});
          localParticipant.setCameraEnabled(false).catch(() => {});
        }
      }
    };
    localParticipant.on(ParticipantEvent.ParticipantPermissionsChanged, handlePermissions);
    return () => {
      localParticipant.off(ParticipantEvent.ParticipantPermissionsChanged, handlePermissions);
    };
  }, [localParticipant, isStaff, onCanSpeakChange]);

  // Auto-enable microphone once for staff on connect (gracefully ignored if no mic hardware/permission)
  useEffect(() => {
    if (!room || !localParticipant || !isStaff || autoMicAttemptedRef.current) return;
    if (room.state !== ConnectionState.Connected) return;
    autoMicAttemptedRef.current = true;
    localParticipant.setMicrophoneEnabled(true).catch((err: any) => {
      console.warn('[LK] Auto-mic skipped:', err?.message || err);
    });
  }, [room, room?.state, localParticipant, isStaff]);

  // Keep shared screen crisp & listen for OS/browser "Stop sharing" click
  useEffect(() => {
    if (!localParticipant || !isScreenShareEnabled) return;
    const pub = localParticipant.getTrackPublication(Track.Source.ScreenShare);
    const mediaTrack = pub?.track?.mediaStreamTrack;
    if (mediaTrack) {
      try {
        mediaTrack.contentHint = 'detail';
      } catch {}
      const onEnded = () => {
        getSocket()?.emit('screen-share-stop', { roomId });
        onToggleScreen(false);
      };
      mediaTrack.addEventListener('ended', onEnded, { once: true });
      return () => mediaTrack.removeEventListener('ended', onEnded);
    }
  }, [localParticipant, isScreenShareEnabled, roomId, onToggleScreen]);

  useEffect(() => {
    const formatMediaError = (err: any, mediaName: string) => {
      const name = err?.name || '';
      const msg = err?.message || String(err || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /denied|permission/i.test(msg)) {
        return `${mediaName} permission was denied. Please allow ${mediaName.toLowerCase()} access in your browser site permissions and try again.`;
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return `No ${mediaName.toLowerCase()} device was found on your computer.`;
      }
      if (name === 'AbortError' || name === 'InvalidStateError') {
        return `${mediaName} selection was cancelled or interrupted.`;
      }
      if (name === 'NotSupportedError') {
        return `${mediaName} is not supported on this browser.`;
      }
      return msg || `Could not start ${mediaName.toLowerCase()}.`;
    };

    onSyncActions({
      toggleAudio: async () => {
        if (!localParticipant || room?.state !== ConnectionState.Connected) {
          toast.info('Connecting to classroom audio, please try again in a second.');
          return;
        }
        if (!isStaff && !canSpeak) {
          toast.info('Raise your hand first so the instructor can enable your microphone.');
          return;
        }
        const next = !localParticipant.isMicrophoneEnabled;
        try {
          await localParticipant.setMicrophoneEnabled(next);
          onToggleAudio(next);
        } catch (e: any) {
          console.error('[LK] toggleAudio error:', e);
          toast.error(formatMediaError(e, 'Microphone'));
          onToggleAudio(localParticipant.isMicrophoneEnabled);
        }
      },

      toggleVideo: async () => {
        if (!localParticipant || room?.state !== ConnectionState.Connected) {
          toast.info('Connecting to classroom stream, please try again in a second.');
          return;
        }
        if (!isStaff && !canSpeak) {
          toast.info('Camera publishing is disabled for view-only mode.');
          return;
        }
        const next = !localParticipant.isCameraEnabled;
        try {
          await localParticipant.setCameraEnabled(next);
          onToggleVideo(next);
        } catch (e: any) {
          console.error('[LK] toggleVideo error:', e);
          toast.error(formatMediaError(e, 'Camera'));
          onToggleVideo(localParticipant.isCameraEnabled);
        }
      },

      toggleScreen: async () => {
        if (!isStaff) {
          toast.error('Only instructors and administrators can share their screen.');
          return;
        }
        if (!localParticipant || room?.state !== ConnectionState.Connected) {
          toast.info('Still connecting to live classroom, please wait a moment and try again.');
          return;
        }

        const currentlySharing = localParticipant.isScreenShareEnabled;
        if (currentlySharing) {
          try {
            await localParticipant.setScreenShareEnabled(false);
            getSocket()?.emit('screen-share-stop', { roomId });
            onToggleScreen(false);
            toast.info('Screen sharing stopped.');
          } catch (e: any) {
            console.warn('[LK] stop screen error:', e);
          }
          return;
        }

        if (!canScreenShare) {
          toast.error('Screen sharing is not supported in this mobile browser. Please share from Windows/Mac Chrome, Edge, or Firefox, or the Axon Android app.');
          return;
        }

        try {
          try {
            await localParticipant.setScreenShareEnabled(true, {
              audio: true,
              contentHint: 'detail',
              resolution: { width: 1920, height: 1080, frameRate: 30 },
            });
          } catch (firstErr: any) {
            // If user explicitly denied/cancelled, do NOT open a second screen-picker dialog!
            const errName = firstErr?.name || '';
            const errMsg = firstErr?.message || '';
            if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || /denied|permission/i.test(errMsg)) {
              throw firstErr;
            }
            // Fallback without system audio (e.g. Firefox or specific Windows window captures)
            await localParticipant.setScreenShareEnabled(true, {
              audio: false,
              contentHint: 'detail',
              resolution: { width: 1920, height: 1080, frameRate: 30 },
            });
          }

          getSocket()?.emit('screen-share-start', { roomId });
          onToggleScreen(true);
          toast.success('Screen sharing started — visible to all students.');
        } catch (e: any) {
          console.warn('[LK] start screen error:', e);
          toast.error(formatMediaError(e, 'Screen Share'));
          onToggleScreen(Boolean(localParticipant.isScreenShareEnabled));
        }
      },
    });
  }, [localParticipant, room, room?.state, isStaff, canSpeak, canScreenShare, roomId, onSyncActions, onToggleAudio, onToggleVideo, onToggleScreen]);

  return null;
}
