// The bundled phone-model base (resources/phones.json, refreshed by scripts/update-phones.mjs), parsed and
// indexed once at load. A damaged file gives an empty index, so the filter then behaves as it did without it.
import phonesJson from '../../resources/phones.json';
import { buildPhoneIndex, parsePhones, type PhoneIndex } from './phones';

export const PHONES: PhoneIndex = buildPhoneIndex(parsePhones(phonesJson));
