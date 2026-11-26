import type { StoreAdapter } from '../core/adapter';
import { gsmok } from './gsmok';
import { marcell } from './marcell';
import { mobilesentrix } from './mobilesentrix';

/** Every supported wholesaler. Add a store by adding its adapter here. */
export const adapters: StoreAdapter[] = [marcell, gsmok, mobilesentrix];
