import { createContext, useContext, type ReactNode } from 'react';
import { useStore } from 'zustand';
import {
  useFocusStore,
  type FocusStoreApi,
  type FocusStoreState,
} from '../../orchestrator';

const defaultFocusStoreApi: FocusStoreApi = {
  getState: useFocusStore.getState,
  getInitialState: useFocusStore.getInitialState,
  setState: useFocusStore.setState,
  subscribe: useFocusStore.subscribe,
};

const FocusStoreContext = createContext<FocusStoreApi>(defaultFocusStoreApi);

export interface FocusStoreProviderProps {
  store?: FocusStoreApi;
  children: ReactNode;
}

export function FocusStoreProvider({ store, children }: FocusStoreProviderProps) {
  return (
    <FocusStoreContext.Provider value={store ?? defaultFocusStoreApi}>
      {children}
    </FocusStoreContext.Provider>
  );
}

export function useAppStore<U>(selector: (state: FocusStoreState) => U): U {
  const storeApi = useContext(FocusStoreContext);
  return useStore(storeApi, selector);
}

export function useFocusStoreApi(): FocusStoreApi {
  return useContext(FocusStoreContext);
}
