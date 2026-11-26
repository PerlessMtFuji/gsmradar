import type { StoreAdapter } from '../core/adapter';
import { ccsonline } from './ccsonline';
import { gsmok } from './gsmok';
import { magboss } from './magboss';
import { marcell } from './marcell';
import { mobileparts } from './mobileparts';
import { mobilesentrix } from './mobilesentrix';

/** Every supported wholesaler. Add a store by adding its adapter here. */
export const adapters: StoreAdapter[] = [marcell, gsmok, magboss, ccsonline, mobilesentrix, mobileparts];
