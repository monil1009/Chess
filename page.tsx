'use client';
import { useState } from 'react';
import { motion } from 'framer-motion';
import { Trophy, Clock, Users, Calendar, Zap, ChevronRight, Crown } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { getApi } from '@/store/authStore';
import { useAuthStore } from '@/store/authStore';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import Link from 'next/link';
import { formatDistanceToNow, format } from 'date-fns';

const STATUS_STYLES: Record<string, string> = {
  upcoming: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
  active:   'bg-green-500/20 text-green-400 border-green-500/30',
  completed:'bg-bg-tertiary text-text-muted border-border-default',
};

export default function TournamentsPage() {
  const api = getApi();
  const { user } = useAuthStore();
  const [activeTab, setActiveTab] = useState<'upcoming' | 'active' | 'completed'>('upcoming');

  const { data: tournaments = [], isLoading, refetch } = useQuery({
    queryKey: ['tournaments', activeTab],
    queryFn: async () => {
      const { data } = await api.get(`/api/tournaments?status=${activeTab}`);
      return data;
    },
  });

  const handleJoin = async (id: string) => {
    if (!user) return toast.error('Sign in to join tournaments');
    try {
      await api.post(`/api/tournaments/${id}/join`);
      toast.success('Joined tournament!');
      refetch();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to join');
    }
  };

  return (
    <div className="min-h-screen pt-16 bg-bg-primary">
      <div className="max-w-5xl mx-auto px-4 py-10">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="font-display text-4xl font-black text-white mb-1 flex items-center gap-3">
              <Trophy size={32} className="text-chess-accent" /> Tournaments
            </h1>
            <p className="text-text-secondary">Compete in Arena and Swiss tournaments</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 mb-6">
          {(['upcoming', 'active', 'completed'] as const).map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={clsx('px-5 py-2.5 rounded-xl text-sm font-medium transition-colors capitalize',
                activeTab === tab ? 'bg-chess-accent text-white' : 'bg-bg-secondary text-text-secondary hover:bg-bg-tertiary border border-border-default')}>
              {tab}
            </button>
          ))}
        </div>

        {/* Tournament list */}
        {isLoading ? (
          <div className="space-y-3">
            {[1,2,3].map(i => <div key={i} className="h-28 skeleton rounded-xl" />)}
          </div>
        ) : tournaments.length === 0 ? (
          <div className="text-center py-20">
            <Trophy size={48} className="text-text-muted mx-auto mb-4" />
            <p className="text-text-secondary text-lg">No {activeTab} tournaments</p>
            <p className="text-text-muted text-sm mt-1">Check back soon!</p>
          </div>
        ) : (
          <div className="space-y-3">
            {tournaments.map((t: any, i: number) => (
              <motion.div key={t.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
                <Link href={`/tournaments/${t.id}`}
                  className="block bg-bg-secondary border border-border-default rounded-xl p-5 hover:border-chess-accent/40 transition-all">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-3 mb-2 flex-wrap">
                        <h3 className="font-bold text-white text-lg truncate">{t.name}</h3>
                        <span className={clsx('px-2.5 py-0.5 rounded-full text-xs font-medium border', STATUS_STYLES[t.status])}>
                          {t.status}
                        </span>
                        <span className={clsx('px-2.5 py-0.5 rounded-full text-xs font-medium border border-border-default bg-bg-tertiary text-text-secondary capitalize')}>
                          {t.type}
                        </span>
                      </div>

                      <div className="flex items-center gap-6 text-sm text-text-muted flex-wrap">
                        <span className="flex items-center gap-1.5">
                          <Clock size={13} />
                          {t.time_control?.replace('_', '+').replace(/([0-9]+)([a-z])/, '$1 $2')}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Users size={13} />
                          {t.player_count || 0}/{t.max_players} players
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Calendar size={13} />
                          {t.status === 'upcoming'
                            ? `Starts ${formatDistanceToNow(new Date(t.start_time), { addSuffix: true })}`
                            : format(new Date(t.start_time), 'MMM d, yyyy')}
                        </span>
                        {t.rounds && (
                          <span className="flex items-center gap-1.5">
                            <Crown size={13} /> {t.rounds} rounds
                          </span>
                        )}
                      </div>

                      {t.description && (
                        <p className="text-text-muted text-sm mt-2 line-clamp-1">{t.description}</p>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-3 shrink-0">
                      {t.status === 'upcoming' && (
                        <button onClick={e => { e.preventDefault(); handleJoin(t.id); }}
                          className="flex items-center gap-2 bg-chess-accent hover:bg-yellow-500 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors">
                          Join <ChevronRight size={14} />
                        </button>
                      )}
                      {t.status === 'active' && (
                        <span className="flex items-center gap-1.5 bg-green-500/10 border border-green-500/30 text-green-400 px-3 py-1.5 rounded-lg text-sm">
                          <Zap size={13} /> Live
                        </span>
                      )}
                      {t.min_rating > 0 && (
                        <span className="text-xs text-text-muted">{t.min_rating}–{t.max_rating} rating</span>
                      )}
                    </div>
                  </div>
                </Link>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
