import { apiClient } from './api';

export interface IUser {
  _id: string;
  name: string;
  email: string;
  avatar?: string;
}

export const getCurrentUser = async (): Promise<IUser> => {
  const response = await apiClient.get<{ user: IUser }>('/api/auth/user');
  return response.data.user;
};

export const logout = async (): Promise<void> => {
  try {
    await apiClient.post('/api/auth/logout');
  } catch {
    // Ignorar errores de red o token expirado al cerrar sesión
  } finally {
    localStorage.removeItem('token');
  }
};