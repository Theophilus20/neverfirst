import { bytesToHex, concat, hexToBytes, numberToHex, stringToBytes, type Hex } from 'viem';

/**
 * The private link is encrypted in the browser with a random key. The box goes
 * on chain, and the key goes in as an encrypted number that only members of an
 * opened group can read.
 */
const BOX_TEXT_BYTES = 400;
const IV_BYTES = 12;

const aesKey = (roomKey: bigint, use: KeyUsage) =>
  crypto.subtle.importKey('raw', hexToBytes(numberToHex(roomKey, { size: 32 })) as BufferSource, 'AES-GCM', false, [use]);

export const fitsRoom = (link: string) => stringToBytes(link).length <= BOX_TEXT_BYTES;

export async function sealRoom(link: string): Promise<{ roomKey: bigint; roomBox: Hex }> {
  const text = stringToBytes(link);
  if (!fitsRoom(link)) throw new Error('Link is too long');
  // Pad to a fixed size so the box doesn't reveal the length of the link.
  const padded = new Uint8Array(BOX_TEXT_BYTES);
  padded.set(text);
  const roomKey = BigInt(bytesToHex(crypto.getRandomValues(new Uint8Array(32))));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(roomKey, 'encrypt'), padded);
  return { roomKey, roomBox: concat([bytesToHex(iv), bytesToHex(new Uint8Array(sealed))]) };
}

export async function openRoom(roomBox: Hex, roomKey: bigint): Promise<string> {
  const bytes = hexToBytes(roomBox);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES) },
    await aesKey(roomKey, 'decrypt'),
    bytes.slice(IV_BYTES),
  );
  return new TextDecoder().decode(plain).replace(/\0+$/, '');
}

/** Only ordinary web links are shown as links. */
export function safeUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
