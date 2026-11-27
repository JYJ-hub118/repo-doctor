import { useMemo } from 'react';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import * as echarts from 'echarts/core';
import { RadarChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { DimensionDetail } from '../../shared/types';

// 按需注册，避免把整套 echarts（1MB+）打进首屏
echarts.use([RadarChart, TooltipComponent, SVGRenderer]);

/** 四维雷达图：让「偏科」一眼可见，比四条进度条更直观 */
export function DimensionRadar({ dimensions }: { dimensions: DimensionDetail[] }) {
  const option = useMemo(
    () => ({
      animationDuration: 700,
      tooltip: { trigger: 'item' },
      radar: {
        indicator: dimensions.map((dimension) => ({ name: dimension.name, max: 100 })),
        radius: '66%',
        splitNumber: 4,
        axisName: { color: '#475569', fontSize: 12 },
        splitLine: { lineStyle: { color: '#e2e8f0' } },
        splitArea: { areaStyle: { color: ['#fbfcff', '#f5f7fb'] } },
        axisLine: { lineStyle: { color: '#e2e8f0' } },
      },
      series: [
        {
          type: 'radar',
          symbolSize: 6,
          data: [
            {
              value: dimensions.map((dimension) => dimension.score),
              name: '维度得分',
              lineStyle: { color: '#6366f1', width: 2 },
              itemStyle: { color: '#6366f1' },
              areaStyle: { color: 'rgba(99, 102, 241, 0.22)' },
            },
          ],
        },
      ],
    }),
    [dimensions],
  );

  return <ReactEChartsCore echarts={echarts} option={option} style={{ height: 290 }} opts={{ renderer: 'svg' }} />;
}
