import { config } from './config';

/**
 * 统一的可展示错误：code 供前端做分支处理，message 直接面向用户。
 * 细节（堆栈、响应体）只写服务端日志，不返回给浏览器。
 */
export class ScanError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = 'ScanError';
  }
}

/** 扫描总时长超限：各阶段协作式检查，避免一次体检无限拖长 */
export function scanTimeoutError(): ScanError {
  return new ScanError(
    'SCAN_TIMEOUT',
    `扫描超过 ${Math.round(config.limits.scanTimeoutMs / 1000)} 秒，已中止；仓库可能过大或网络不稳定，请稍后重试`,
    504,
  );
}

export function toUserError(error: unknown): { code: string; message: string; statusCode: number } {
  if (error instanceof ScanError) {
    return { code: error.code, message: error.message, statusCode: error.statusCode };
  }
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return { code: 'TIMEOUT', message: '请求超时，仓库可能过大或网络不稳定，请稍后重试', statusCode: 504 };
  }
  return { code: 'INTERNAL', message: '扫描失败，请稍后重试', statusCode: 500 };
}
