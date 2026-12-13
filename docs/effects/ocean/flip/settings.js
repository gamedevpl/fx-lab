// The solver and WGSL constants must agree for the lifetime of the page.
// The standalone player opts into the live grid. Imports for captures
// and the single-wave section keep the original reference grid.
export function settings(params,defaultQuality="full") {
  const ocean=params.has("mode") ? params.get("mode")!=="lab"
    : !params.has("frame") && params.get("view")!=="slice";
  const realtime=ocean && (params.get("quality")??defaultQuality)==="60";
  return {ocean,realtime};
}

export const {ocean,realtime}=settings(new URLSearchParams(globalThis.location?.search),
  globalThis.document?.documentElement.dataset.quality);
