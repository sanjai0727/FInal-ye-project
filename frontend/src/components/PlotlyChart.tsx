import React from "react";
import Plotly from "plotly.js-dist-min";
import createPlotlyComponent from "react-plotly.js/factory";

const Plot = createPlotlyComponent(Plotly);

interface Props {
  data: any[];
  layout?: Record<string, any>;
  height?: number;
}

export const PlotlyChart: React.FC<Props> = ({ data, layout = {}, height = 360 }) => {
  return (
    <Plot
      data={data}
      layout={{
        paper_bgcolor: "rgba(7, 24, 46, 0)",
        plot_bgcolor: "rgba(4, 13, 26, 0.7)",
        font: { color: "#cbd5e1", size: 12 },
        margin: { l: 55, r: 25, t: 38, b: 48 },
        xaxis: { gridcolor: "rgba(56, 189, 248, 0.12)", zerolinecolor: "rgba(56, 189, 248, 0.2)" },
        yaxis: { gridcolor: "rgba(56, 189, 248, 0.12)", zerolinecolor: "rgba(56, 189, 248, 0.2)" },
        ...layout,
        height,
      }}
      config={{ responsive: true, displaylogo: false }}
      style={{ width: "100%" }}
      useResizeHandler
    />
  );
};
