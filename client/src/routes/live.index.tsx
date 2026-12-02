import { createFileRoute, Navigate } from '@tanstack/react-router';
import { useState, useEffect } from 'react';
import { useClassroomStore } from '@/lib/classroomStore';

export const Route = createFileRoute('/live/')({
  component: LiveRedirect,
});

function LiveRedirect() {
  const { currentUser, authReady } = useClassroomStore();
  const [hasMounted, setHasMounted] = useState(false);

  useEffect(() => {
    setHasMounted(true);
  }, []);

  if (!hasMounted || !authReady) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#06060E] text-white gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-purple-500 border-t-transparent" />
        <p className="text-sm text-white/70 font-medium">Checking session...</p>
      </div>
    );
  }

  if (!currentUser) {
    return <Navigate to="/login" search={{ redirect: '/live' }} />;
  }

  if (currentUser.role === 'admin' || currentUser.role === 'faculty' || currentUser.role === 'superadmin') {
    return <Navigate to="/admin/dashboard" />;
  }

  return <Navigate to="/student/live" />;
}
