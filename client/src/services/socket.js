import { io } from 'socket.io-client';

function resolveSocketServerUrl() {
  if (import.meta.env.VITE_SERVER_URL) {
    return String(import.meta.env.VITE_SERVER_URL).replace(/\/+$/, '');
  }
  if (import.meta.env.VITE_API_URL) {
    return String(import.meta.env.VITE_API_URL).replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return 'http://localhost:5000';
  }
  return 'https://api1.axonmedacademy.com';
}

const SERVER_URL = resolveSocketServerUrl();

let socket = null;
let currentSocketToken = null;

export function connectSocket({ token, guestName } = {}) {
  const normalizedToken = token || null;

  // Recreate socket if an authenticated JWT arrives after an unauthenticated connection
  if (socket && normalizedToken && currentSocketToken !== normalizedToken) {
    socket.disconnect();
    socket = null;
    currentSocketToken = null;
  }

  if (!socket) {
    currentSocketToken = normalizedToken;
    socket = io(SERVER_URL, {
      auth: {
        token: normalizedToken || undefined,
        guestName: guestName || undefined,
      },
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
    });
  } else if (!socket.connected) {
    socket.connect();
  }
  return socket;
}

export function getSocket() {
  return socket;
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
    currentSocketToken = null;
  }
}
