import '@urban-toolkit/autk-ui/styles.css';
import { type AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { bindUrl, choices } from '@urban-toolkit/autk-ui';
import { applyCameraPose, cameraParam, readCameraPose } from '../camera-param';

export default function enhance({ map }: { map: AutkMap }) {
  // Example focus
  const view = choices({ cam: cameraParam() });
  const unbind = bindUrl(view, { part: 'hash' });
  if (view.value.cam) applyCameraPose(map, view.value.cam);
  // End focus
  const stop = view.onChange(({ cam }, _prev, options) => {
    if (options.source === 'map') return;
    if (cam) applyCameraPose(map, cam);
    else map.fitBounds();
  });
  function save(event: { phase?: string; source?: string }) {
    if (event.phase === 'end' && event.source === 'pointer') {
      view.set('cam', readCameraPose(map), { source: 'map', history: 'replace' });
    }
  }
  map.events.on(MapEvent.CAMERA, save);
  return () => { map.events.off(MapEvent.CAMERA, save); stop(); unbind(); };
}
