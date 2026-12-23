// Autark UI: DOM-free state, URL codecs, linked views, and async guards for Autark apps.
// DOM controls live under '@urban-toolkit/autk-ui/dom'.
export {
  choice,
  custom,
  date,
  decimal,
  flag,
  integer,
  interval,
  list,
  numbers,
  omitDefault,
  optional,
  text,
  type Choice,
  type ChoiceList,
  type Codec,
  type Interval,
} from './state/codecs';
export {
  choices,
  type ChangeOptions,
  type Choices,
  type Fields,
  type HistoryMode,
  type Values,
} from './state/choices';
export { bindUrl, type UrlBrowser, type UrlOptions } from './state/url';
export { linked } from './coordination/linked';
export { Latest, Opening, type Current } from './coordination/latest';
export { cameraParam, normalizeCameraPose, type CameraPose, type CameraSnapshot } from './state/camera-param';
export { ringParam, ringsParam, polygonsParam, type RingOptions } from './state/regions';
