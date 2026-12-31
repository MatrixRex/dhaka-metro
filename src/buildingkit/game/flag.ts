/** The building kit is what the game draws; `?buildings=old` brings the earlier facades back, to compare. */
export const useBuildingKit = () => typeof location === 'undefined' || new URLSearchParams(location.search).get('buildings') !== 'old'
