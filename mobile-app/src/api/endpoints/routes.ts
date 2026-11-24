import type { ApiEnvelope } from '../../types/api';
import type { RouteProvinceOptions } from '../../types/route';
import { apiClient } from '../client';

export const routesApi = {
  async getProvinces(): Promise<RouteProvinceOptions> {
    const response = await apiClient.get<ApiEnvelope<RouteProvinceOptions>>('/routes/provinces');
    return response.data.data;
  },
};
