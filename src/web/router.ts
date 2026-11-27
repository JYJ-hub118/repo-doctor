import { useEffect, useState } from 'react';

/** 极简 hash 路由：报告页可以直接分享 `#/report/{id}`，无需引入路由库 */
export function navigate(path: string): void {
  if (window.location.hash !== path) {
    window.location.hash = path;
  }
}

export function useHashRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash || '#/');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}
