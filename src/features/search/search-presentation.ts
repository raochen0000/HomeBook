export type SearchPresentation = 'invalid' | 'history' | 'skeleton' | 'results';

export type SearchPresentationInput = {
  isValid: boolean;
  hasCurrentQuery: boolean;
  isSearching: boolean;
};

export function getSearchPresentation({
  isValid,
  hasCurrentQuery,
  isSearching,
}: SearchPresentationInput): SearchPresentation {
  if (!isValid) return 'invalid';
  if (!hasCurrentQuery) return 'history';
  return isSearching ? 'skeleton' : 'results';
}

export type SearchPageState = 'invalid' | 'history' | 'skeleton' | 'error' | 'empty' | 'results';

/** Keep the content and the floating toolbar inset in sync as the query changes. */
export function getSearchPageState({
  presentation,
  loading,
  error,
  hasResults,
}: {
  presentation: SearchPresentation;
  loading: boolean;
  error: boolean;
  hasResults: boolean;
}): SearchPageState {
  if (presentation === 'invalid' || presentation === 'history') return presentation;
  if (presentation === 'skeleton' || loading) return 'skeleton';
  if (error) return 'error';
  return hasResults ? 'results' : 'empty';
}

export function shouldShowSearchHistory(keyword: string, historyCount: number): boolean {
  return !keyword.trim() && historyCount > 0;
}

export function shouldLockFilterControls(filterInteractionId: number, deferredFilterInteractionId: number): boolean {
  return filterInteractionId !== deferredFilterInteractionId;
}
