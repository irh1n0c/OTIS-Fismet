// frontend/src/services/api.ts
import axios from 'axios';

// --- NUEVAS INTERFACES (basadas en tu MongoModelo.js) ---

// 1. Interface para el reporte individual (el sub-documento)
export interface IReporteIndividual {
  _id: string;
  fecha: string;
  metrologo: string;
  codigoEquipo: string;
  observaciones: string;
  imagenesEquipo: Array<{
    url: string;
    public_id: string;
  }>;
}


// 2. Interface para el documento principal (el Bloque)
// Esta es la misma que usas en FormularioEnvio.tsx
export interface IBloque {
  _id: string;
  departamento: string;
  nombreCliente: string;
  reportes: IReporteIndividual[];
  createdAt: string; // Añadido por timestamps
  updatedAt: string; // Añadido por timestamps
}

export interface IPaginatedBloquesResponse {
  bloques: IBloque[];
  page: number;
  totalPages: number;
  totalItems: number;
}

// 3. Interface para la respuesta al crear un reporte
interface ISubirReporteResponse {
  msg: string;
  bloque: IBloque; // El backend devuelve el 'bloque' actualizado
}

// --- CLIENTE AXIOS UNIFICADO ---

export const API_URL = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
// En DEV: dejamos baseURL vacío para que Vite proxy maneje /api (también desde móviles en LAN)
// En PROD: usamos VITE_API_URL sin barra final (si está vacío, aplica el rewrite de vercel.json)
export const API_BASE_URL = import.meta.env.DEV ? '' : API_URL;
export const GOOGLE_AUTH_URL = `${API_BASE_URL}/api/auth/google`;
export const UNAUTHORIZED_EVENT = 'auth:unauthorized';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const isUnauthorizedEmail =
      status === 403 && error.response?.data?.code === 'UNAUTHORIZED_EMAIL';

    if (status === 401 || isUnauthorizedEmail) {
      const hadToken = Boolean(localStorage.getItem('token'));
      localStorage.removeItem('token');
      if (hadToken) {
        window.dispatchEvent(
          new CustomEvent(UNAUTHORIZED_EVENT, {
            detail: { error: isUnauthorizedEmail ? 'unauthorized_email' : 'session_expired' },
          })
        );
      }
    }
    return Promise.reject(error);
  }
);

export const subirReporte = async (formData: FormData): Promise<ISubirReporteResponse> => {
  // El tipo de respuesta ahora es ISubirReporteResponse
  const response = await apiClient.post<ISubirReporteResponse>('/api/reportes', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
  });
  return response.data; // Devuelve { msg: '...', bloque: {...} }
};
export const obtenerBloquesRecientes = async (limit = 10): Promise<IBloque[]> => {
  try {
    const response = await apiClient.get<IBloque[]>('/api/reportes/recientes', {
      params: { limit }
    });
    const data = response.data;
    if (Array.isArray(data)) {
      return data;
    }
  } catch (error: any) {
    if (error.response?.status === 404) {
      const fallbackResponse = await apiClient.get<IBloque[]>('/api/reportes', {
        params: { recientes: limit }
      });
      if (Array.isArray(fallbackResponse.data)) {
        return fallbackResponse.data.slice(0, limit);
      }
    }
    throw error;
  }
  throw new Error('Respuesta inválida del servidor: se esperaba un array de bloques');
};

export const obtenerReportes = async (limit = 10): Promise<IBloque[]> => {
  return obtenerBloquesRecientes(limit);
};

export const obtenerReportesPaginados = async (page = 1, limit = 10, equipo = ''): Promise<IPaginatedBloquesResponse> => {
  const response = await apiClient.get<IPaginatedBloquesResponse>('/api/reportes', {
    params: { page, limit, equipo: equipo.trim() || undefined }
  });
  return response.data;
};


/**
 * Añade más imágenes a un reporte existente.
 */
export const anadirImagenesReporte = async (formData: FormData): Promise<IBloque> => {
  const response = await apiClient.patch<{ msg: string, bloque: IBloque }>('/api/reportes/imagenes', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
  });
  return response.data.bloque; // Devuelve solo el bloque actualizado
};

export const crearNuevoBloque = async (departamento: string, nombreCliente: string): Promise<IBloque> => {
  const response = await apiClient.post<{ msg: string, bloque: IBloque }>('/api/reportes/bloque', {
    departamento,
    nombreCliente
  });
  return response.data.bloque;
};

export const actualizarBloque = async (
  bloqueId: string,
  departamento: string,
  nombreCliente: string
): Promise<IBloque> => {
  const response = await apiClient.patch<{ msg: string; bloque: IBloque }>(
    `/api/reportes/bloque/${bloqueId}`,
    { departamento, nombreCliente }
  );
  return response.data.bloque;
};

export const eliminarBloque = async (
  bloqueId: string
): Promise<{ msg: string; bloqueId: string }> => {
  const response = await apiClient.delete<{ msg: string; bloqueId: string }>(
    `/api/reportes/bloque/${bloqueId}`
  );
  return response.data;
};

/**
 * Actualiza los campos de un equipo (reporte) existente
 */
export const actualizarEquipo = async (
  bloqueId: string,
  reporteId: string,
  datos: Partial<IReporteIndividual>
): Promise<IBloque> => {
  const response = await apiClient.patch<{ msg: string, bloque: IBloque }>(
    `/api/reportes/${bloqueId}/${reporteId}`,
    datos
  );
  return response.data.bloque;
};

/**
 * Elimina un equipo (reporte) de la base de datos
 */
export const eliminarEquipo = async (
  bloqueId: string,
  reporteId: string
): Promise<IBloque> => {
  const response = await apiClient.delete<{ msg: string, bloque: IBloque }>(
    `/api/reportes/${bloqueId}/${reporteId}`
  );
  return response.data.bloque;
};

/**
 * Obtiene un equipo específico
 */
export const obtenerEquipo = async (
  bloqueId: string,
  reporteId: string
): Promise<IReporteIndividual> => {
  const response = await apiClient.get<{ msg: string, reporte: IReporteIndividual }>(
    `/api/reportes/${bloqueId}/${reporteId}`
  );
  return response.data.reporte;
};

/**
 * Busca un equipo por código
 */
export const buscarEquipoPorCodigo = async (codigoEquipo: string): Promise<{ bloque: IBloque, reporte: IReporteIndividual }> => {
  const response = await apiClient.get<{ msg: string, bloque: IBloque, reporte: IReporteIndividual }>(
    `/api/reportes/buscar/${codigoEquipo}`
  );
  return {
    bloque: response.data.bloque,
    reporte: response.data.reporte
  };
};
