import { createContext, useContext } from 'react';

/** See DataCacheProvider for how the cache works. */
const DataCacheContext = createContext(null);

export function useDataCache() {
  const ctx = useContext(DataCacheContext);
  if (!ctx) {
    throw new Error('useDataCache must be used inside <DataCacheProvider>');
  }
  return ctx;
}

export default DataCacheContext;
