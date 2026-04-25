'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Swords, Puzzle, Trophy, BarChart3, BookOpen, Crown,
  User, Settings, LogOut, Menu, X, ChevronDown, Zap, Shield, Bot,
  GraduationCap, Sparkles, LayoutDashboard,
} from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { clsx } from 'clsx';

const navItems = [
  { href: '/play',        label: 'Play',        icon: Swords       },
  { href: '/computer',    label: 'vs Computer', icon: Bot          },
  { href: '/puzzles',     label: 'Puzzles',     icon: Puzzle       },
  { href: '/coaches',     label: 'Coaches',     icon: GraduationCap},
  { href: '/tournaments', label: 'Tournaments', icon: Trophy       },
  { href: '/analysis',    label: 'Analysis',    icon: BarChart3    },
  { href: '/leaderboard', label: 'Leaderboard', icon: Crown        },
];

export function Navbar() {
  const { user, logout } = useAuthStore();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const handleLogout = async () => {
    await logout();
    router.push('/');
    setUserMenuOpen(false);
  };

  const getRatingColor = (rating: number) => {
    if (rating >= 2200) return 'text-yellow-400';
    if (rating >= 2000) return 'text-purple-400';
    if (rating >= 1800) return 'text-blue-400';
    if (rating >= 1600) return 'text-green-400';
    if (rating >= 1400) return 'text-orange-400';
    return 'text-text-secondary';
  };

  return (
    <nav className={clsx(
      'fixed top-0 left-0 right-0 z-50 transition-all duration-300',
      scrolled ? 'bg-bg-primary/95 backdrop-blur-md border-b border-border-default shadow-lg' : 'bg-transparent'
    )}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="w-8 h-8 bg-chess-accent rounded-lg flex items-center justify-center transform group-hover:rotate-12 transition-transform duration-300">
              <span className="text-white font-bold text-lg leading-none">♟</span>
            </div>
            <span className="font-display font-bold text-xl text-white tracking-tight">
              Chess<span className="text-chess-accent">Pro</span>
            </span>
          </Link>

          {/* Desktop Nav */}
          <div className="hidden md:flex items-center gap-1">
            {navItems.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className={clsx(
                  'flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-200',
                  pathname.startsWith(href)
                    ? 'bg-chess-accent/20 text-chess-accent'
                    : 'text-text-secondary hover:text-text-primary hover:bg-bg-tertiary'
                )}
              >
                <Icon size={15} />
                {label}
              </Link>
            ))}
          </div>

          {/* Right side */}
          <div className="hidden md:flex items-center gap-3">
            {user ? (
              <>
                <Link
                  href="/play"
                  className="flex items-center gap-2 bg-chess-accent hover:bg-yellow-500 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
                >
                  <Swords size={15} />
                  Play Now
                </Link>

                {/* User menu */}
                <div className="relative">
                  <button
                    onClick={() => setUserMenuOpen(!userMenuOpen)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-bg-tertiary transition-colors"
                  >
                    <div className="w-8 h-8 rounded-full bg-bg-tertiary flex items-center justify-center border border-border-default overflow-hidden">
                      {user.avatar ? (
                        <img src={user.avatar} alt={user.username} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-sm font-bold text-chess-accent">{user.username[0].toUpperCase()}</span>
                      )}
                    </div>
                    <div className="text-left">
                      <div className="text-sm font-medium text-text-primary">{user.username}</div>
                      <div className={clsx('text-xs', getRatingColor(user.rating_rapid))}>
                        {user.rating_rapid} rapid
                      </div>
                    </div>
                    <ChevronDown size={14} className={clsx('text-text-muted transition-transform', userMenuOpen && 'rotate-180')} />
                  </button>

                  <AnimatePresence>
                    {userMenuOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: -8, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -8, scale: 0.95 }}
                        transition={{ duration: 0.15 }}
                        className="absolute right-0 mt-2 w-56 bg-bg-secondary border border-border-default rounded-xl shadow-2xl py-2"
                      >
                        <div className="px-4 py-3 border-b border-border-default">
                          <div className="text-sm font-semibold">{user.username}</div>
                          <div className="text-xs text-text-muted">{user.email}</div>
                          <div className="flex gap-3 mt-2 text-xs text-text-secondary">
                            <span>{user.rating_rapid}R</span>
                            <span>{user.rating_blitz}B</span>
                            <span>{user.rating_bullet}•</span>
                          </div>
                        </div>
                        
                        <Link href={`/profile/${user.username}`} onClick={() => setUserMenuOpen(false)} 
                              className="flex items-center gap-3 px-4 py-2.5 hover:bg-bg-tertiary text-sm transition-colors">
                          <User size={15} className="text-text-muted" /> Profile
                        </Link>
                        <Link href="/dashboard" onClick={() => setUserMenuOpen(false)}
                              className="flex items-center gap-3 px-4 py-2.5 hover:bg-bg-tertiary text-sm transition-colors">
                          <LayoutDashboard size={15} className="text-text-muted" /> Dashboard
                        </Link>
                        <Link href="/subscribe" onClick={() => setUserMenuOpen(false)}
                              className="flex items-center gap-3 px-4 py-2.5 hover:bg-bg-tertiary text-sm transition-colors text-chess-accent">
                          <Sparkles size={15} /> Upgrade Plan
                        </Link>
                        <Link href="/settings" onClick={() => setUserMenuOpen(false)}
                              className="flex items-center gap-3 px-4 py-2.5 hover:bg-bg-tertiary text-sm transition-colors">
                          <Settings size={15} className="text-text-muted" /> Settings
                        </Link>
                        {user.role === 'admin' && (
                          <Link href="/admin" onClick={() => setUserMenuOpen(false)}
                                className="flex items-center gap-3 px-4 py-2.5 hover:bg-bg-tertiary text-sm transition-colors text-chess-accent">
                            <Shield size={15} /> Admin Panel
                          </Link>
                        )}
                        <div className="border-t border-border-default mt-1 pt-1">
                          <button onClick={handleLogout}
                                  className="flex items-center gap-3 px-4 py-2.5 hover:bg-bg-tertiary text-sm w-full text-red-400 transition-colors">
                            <LogOut size={15} /> Sign Out
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link href="/login" className="px-4 py-2 text-sm text-text-secondary hover:text-text-primary transition-colors">
                  Sign In
                </Link>
                <Link href="/signup" className="px-4 py-2 bg-chess-accent hover:bg-yellow-500 text-white rounded-lg text-sm font-semibold transition-colors">
                  Sign Up Free
                </Link>
              </div>
            )}
          </div>

          {/* Mobile menu button */}
          <button className="md:hidden p-2 rounded-lg hover:bg-bg-tertiary" onClick={() => setMobileOpen(!mobileOpen)}>
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="md:hidden bg-bg-secondary border-t border-border-default"
          >
            <div className="px-4 py-4 space-y-1">
              {navItems.map(({ href, label, icon: Icon }) => (
                <Link key={href} href={href} onClick={() => setMobileOpen(false)}
                      className={clsx('flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium transition-colors',
                        pathname.startsWith(href) ? 'bg-chess-accent/20 text-chess-accent' : 'text-text-secondary hover:bg-bg-tertiary')}>
                  <Icon size={18} /> {label}
                </Link>
              ))}
              <div className="pt-4 border-t border-border-default">
                {user ? (
                  <>
                    <Link href={`/profile/${user.username}`} onClick={() => setMobileOpen(false)}
                          className="flex items-center gap-3 px-3 py-3 rounded-lg text-sm hover:bg-bg-tertiary">
                      <User size={18} /> Profile
                    </Link>
                    <button onClick={handleLogout} className="flex items-center gap-3 px-3 py-3 rounded-lg text-sm w-full text-red-400 hover:bg-bg-tertiary">
                      <LogOut size={18} /> Sign Out
                    </button>
                  </>
                ) : (
                  <div className="flex flex-col gap-2">
                    <Link href="/login" onClick={() => setMobileOpen(false)}
                          className="block text-center px-4 py-2.5 rounded-lg border border-border-default text-sm hover:bg-bg-tertiary">Sign In</Link>
                    <Link href="/signup" onClick={() => setMobileOpen(false)}
                          className="block text-center px-4 py-2.5 rounded-lg bg-chess-accent text-white text-sm font-semibold">Sign Up Free</Link>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </nav>
  );
}
