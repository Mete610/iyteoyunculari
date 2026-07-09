// Custom HTTP client for API interactions that replaces direct Supabase client calls.

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

// Helpers to handle tokens
export const getAuthToken = () => localStorage.getItem('admin_token');
export const setAuthToken = (token: string) => localStorage.setItem('admin_token', token);
export const removeAuthToken = () => localStorage.removeItem('admin_token');

// Main apiClient object
export const apiClient = {
    getHeaders(isMultipart = false) {
        const headers: HeadersInit = {};
        if (!isMultipart) {
            headers['Content-Type'] = 'application/json';
        }
        const token = getAuthToken();
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        return headers;
    },

    async get(endpoint: string) {
        const response = await fetch(`${API_URL}${endpoint}`, {
            method: 'GET',
            headers: this.getHeaders(),
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || 'Bir hata oluştu.');
        }
        return data;
    },

    async post(endpoint: string, body: any, isMultipart = false) {
        const response = await fetch(`${API_URL}${endpoint}`, {
            method: 'POST',
            headers: this.getHeaders(isMultipart),
            body: isMultipart ? body : JSON.stringify(body),
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || 'Bir hata oluştu.');
        }
        return data;
    },

    async put(endpoint: string, body: any) {
        const response = await fetch(`${API_URL}${endpoint}`, {
            method: 'PUT',
            headers: this.getHeaders(),
            body: JSON.stringify(body),
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || 'Bir hata oluştu.');
        }
        return data;
    },

    async delete(endpoint: string) {
        const response = await fetch(`${API_URL}${endpoint}`, {
            method: 'DELETE',
            headers: this.getHeaders(),
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || 'Bir hata oluştu.');
        }
        return data;
    }
};
