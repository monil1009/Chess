import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import axios from 'axios';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

export interface User {
  id: string;
  username: string;
  email: string;
  role: string;
  rating_rapid: number;
  rating_blitz: number;
  rating_bullet: number;
  rating_puzzle: number;
  avatar?: string;
  country?: string;
  bio?: string;
  puzzle_streak?: number;
  max_puzzle_streak?: number;
}

interface AuthState {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  login: (usernameOrEmail: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string, country?: string) => Promise<void>;
  logout: () => Promise<void>;
  fetchMe: () => Promise<void>;
  updateUser: (updates: Partial<User>) => void;
}

const api = axios.create({ baseURL: API });

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isLoading: false,

      login: async (usernameOrEmail, password) => {
        set({ isLoading: true });
        try {
          const { data } = await api.post('/api/auth/login', { usernameOrEmail, password });
          set({ user: data.user, token: data.token, isLoading: false });
        } catch (error: any) {
          set({ isLoading: false });
          throw new Error(error.response?.data?.error || 'Login failed');
        }
      },

      register: async (username, email, password, country) => {
        set({ isLoading: true });
        try {
          const { data } = await api.post('/api/auth/register', { username, email, password, country });
          set({ user: data.user, token: data.token, isLoading: false });
        } catch (error: any) {
          set({ isLoading: false });
          throw new Error(error.response?.data?.error || 'Registration failed');
        }
      },

      logout: async () => {
        try {
          await api.post('/api/auth/logout');
        } catch {}
        set({ user: null, token: null });
      },

      fetchMe: async () => {
        try {
          const { data } = await api.get('/api/auth/me');
          set({ user: data });
        } catch {
          set({ user: null, token: null });
        }
      },

      updateUser: (updates) => {
        const current = get().user;
        if (current) set({ user: { ...current, ...updates } });
      }
    }),
    { name: 'chess-auth', partialize: (state) => ({ user: state.user, token: state.token }) }
  )
);

export const getApi = () => {
  const token = useAuthStore.getState().token;
  return axios.create({
    baseURL: API,
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
};
