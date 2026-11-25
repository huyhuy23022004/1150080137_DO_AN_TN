import type { ApiEnvelope } from '../../types/api';
import type { RouteProvinceOptions, RouteSummary } from '../../types/route';
import { apiClient } from '../client';

export const routesApi = {
  async getProvinces(): Promise<RouteProvinceOptions> {
    const response = await apiClient.get<ApiEnvelope<RouteProvinceOptions>>('/routes/provinces');
    return response.data.data;
  },

  async list(): Promise<RouteSummary[]> {
    const response = await apiClient.get<ApiEnvelope<RouteSummary[]>>('/routes', {
      params: { limit: 20 },
    });
    return response.data.data;
  },
};
