import '@urban-toolkit/autk-ui/styles.css';
import { choice, choices } from '@urban-toolkit/autk-ui';
import { tabs } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const host = document.querySelector('#plotBody')!;
  const scatter = host.querySelector('#plotScatter')!;
  const histogram = host.querySelector('#plotHistogram')!;
  // Example focus
  const view = choices({ chart: choice(['Scatterplot', 'Histogram'], 'Scatterplot') });
  const charts = tabs(view, 'chart', { label: 'Chart views', text: name => name });
  charts.panels.Scatterplot.append(scatter);
  charts.panels.Histogram.append(histogram);
  // End focus
  host.append(charts.element);
  return () => {
    host.append(scatter, histogram);
    charts.dispose();
    charts.element.remove();
  };
}
