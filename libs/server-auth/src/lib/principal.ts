/** The authenticated identity attached to each request. */
export interface Principal {
  id: string;
  name: string;
  isGuest: boolean;
}

/** The single local identity used in guest mode (no login). */
export const GUEST_PRINCIPAL: Principal = {
  id: 'guest',
  name: 'Guest',
  isGuest: true,
};
