import type { Report, ScanJobView } from '../shared/types';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError('NETWORK', '网络异常，请检查连接后重试');
  }
  const data = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  if (!res.ok) {
    throw new ApiError(data.code || `HTTP_${res.status}`, data.message || '请求失败，请稍后重试');
  }
  return data as T;
}

export interface RecentItem {
  id: string;
  createdAt: string;
  repo: {
    fullName: string;
    url: string;
    description: string | null;
    language: string | null;
  };
  score: number;
  grade: Report['grade'];
  gradeLabel: string;
}

export const api = {
  startScan(url: string): Promise<ScanJobView> {
    return request<ScanJobView>('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
  },

  getScan(id: string): Promise<ScanJobView> {
    return request<ScanJobView>(`/api/scan/${encodeURIComponent(id)}`);
  },

  getReport(id: string): Promise<Report> {
    return request<Report>(`/api/report/${encodeURIComponent(id)}`);
  },

  async recent(): Promise<{ items: RecentItem[] }> {
    return request<{ items: RecentItem[] }>('/api/reports/recent?limit=6');
  },
};
