// The solver and WGSL constants must agree for the lifetime of the page.
// The FX Lab player opts into the live grid. Imports for captures
// and the single-wave section keep the original reference grid.
export function settings(params,defaultQuality="full") {
  const ocean=params.has("mode") ? params.get("mode")!=="lab"
    : !params.has("frame") && params.get("view")!=="slice";
  const realtime=ocean && (params.get("quality")??defaultQuality)==="60";
  return {ocean,realtime};
}

export let {ocean,realtime}=settings(new URLSearchParams(globalThis.location?.search));

// The shell canonicalises the URL before loading the effect. Use the original
// link once, before importing any module that specialises WGSL for this grid.
export function configurePlayer(params) {
  ({ocean,realtime}=settings(params,"60"));
}
