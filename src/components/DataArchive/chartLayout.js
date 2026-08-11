// 归档图表的响应式画布尺寸工具
import { useEffect, useRef, useState } from 'react';

export const useResponsiveChartWidth = (fallbackWidth) => {
  const containerRef = useRef(null);
  const [viewportWidth, setViewportWidth] = useState(fallbackWidth);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;

    const updateWidth = () => {
      const nextWidth = element.clientWidth > 0 ? element.clientWidth - 16 : fallbackWidth;
      setViewportWidth(Math.max(240, Math.round(nextWidth)));
    };

    updateWidth();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fallbackWidth]);

  return [containerRef, viewportWidth];
};
