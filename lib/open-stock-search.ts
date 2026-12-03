export const OPEN_SEARCH_EVENT = 'open-search';
export const openSearch = () => window.dispatchEvent(new Event(OPEN_SEARCH_EVENT));
