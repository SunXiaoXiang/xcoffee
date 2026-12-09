import { sign, verify } from 'hono/jwt';
import type { StaffRole } from '@xcoffee/shared';

export interface StaffJwtPayload {
  aud: 'staff';
  staffId: string;
  storeId: string;
  role: StaffRole;
  displayName: string;
  exp: number;
}

export interface CustomerJwtPayload {
  aud: 'customer';
  customerId: string;
  openid: string;
  exp: number;
}

export async function signStaffToken(
  payload: Omit<StaffJwtPayload, 'aud' | 'exp'>,
  secret: string,
): Promise<string> {
  return sign(
    {
      ...payload,
      aud: 'staff',
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
    },
    secret,
  );
}

export async function signCustomerToken(
  payload: Omit<CustomerJwtPayload, 'aud' | 'exp'>,
  secret: string,
): Promise<string> {
  return sign(
    {
      ...payload,
      aud: 'customer',
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
    },
    secret,
  );
}

export async function verifyAppToken(
  token: string,
  secret: string,
): Promise<StaffJwtPayload | CustomerJwtPayload> {
  const decoded = await verify(token, secret, 'HS256');
  return decoded as unknown as StaffJwtPayload | CustomerJwtPayload;
}
