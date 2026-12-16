import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  AreaChart,
  Area,
  CartesianGrid,
} from 'recharts';
import { DarkCard } from '@/components/portal/PortalShell';

export function AdminGamesAnalyticsCharts({
  dailySeries,
  gameAnalytics,
}: {
  dailySeries: any[];
  gameAnalytics: any[];
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <DarkCard>
        <h3 className="font-display font-bold text-base mb-4">Daily Game Sessions & Passes</h3>
        {dailySeries?.length > 0 ? (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                <XAxis dataKey="date" stroke="rgba(255,255,255,0.5)" fontSize={10} />
                <YAxis stroke="rgba(255,255,255,0.5)" fontSize={10} />
                <Tooltip contentStyle={{ background: '#0B1437', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 12 }} />
                <Area type="monotone" dataKey="sessions" stroke="#2D9CDB" fill="rgba(45,156,219,0.25)" />
                <Area type="monotone" dataKey="passed" stroke="#C5F542" fill="rgba(197,245,66,0.2)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="text-xs text-cream/50 py-10 text-center">No completed game activity in selected window yet.</p>
        )}
      </DarkCard>

      <DarkCard>
        <h3 className="font-display font-bold text-base mb-4">Game Popularity & Course Activity</h3>
        {gameAnalytics?.length > 0 ? (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={gameAnalytics}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                <XAxis dataKey="gameType" stroke="rgba(255,255,255,0.5)" fontSize={10} />
                <YAxis stroke="rgba(255,255,255,0.5)" fontSize={10} />
                <Tooltip contentStyle={{ background: '#0B1437', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 12 }} />
                <Bar dataKey="totalSessions" name="Sessions" fill="#F4B400" radius={[6, 6, 0, 0]} />
                <Bar dataKey="passedCount" name="Passed" fill="#C5F542" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : null}
      </DarkCard>
    </div>
  );
}
