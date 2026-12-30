import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

function getCookie(name) {
  const match = document.cookie.match(new RegExp(`(^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[2]) : '';
}

const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const method = (config.method || 'get').toLowerCase();
  if (['post', 'put', 'patch', 'delete'].includes(method)) {
    const csrf = getCookie('aura_csrf');
    if (csrf) {
      config.headers['X-CSRF-Token'] = csrf;
    }
  }
  const token = localStorage.getItem('aura_access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const message =
      error?.response?.data?.error?.message ||
      error?.response?.data?.message ||
      error?.message ||
      'Erreur de communication avec le serveur';
    const normalized = new Error(message);
    normalized.status = error?.response?.status;
    normalized.code = error?.response?.data?.error?.code;
    normalized.details = error?.response?.data?.error?.details;
    return Promise.reject(normalized);
  }
);

export default api;
