export const MAX_PROFILES = 10;
export const MAX_TVS = 50;

export interface ProfileTv {
  id: string;
  brandId: 'roku';
  name: string;
  host: string;
  isDefault: boolean;
}

export interface Profile {
  id: string;
  name: string;
  tvs: ProfileTv[];
  version: number;
}

export type SaveResult =
  | { status: 'saved'; version: number }
  | { status: 'conflict' | 'not-found' | 'limit' };

export interface ProfileRepository {
  list(userId: string): Promise<Profile[]>;
  count(userId: string): Promise<number>;
  create(userId: string, profile: Profile): Promise<SaveResult>;
  update(userId: string, profile: Profile): Promise<SaveResult>;
  remove(userId: string, id: string): Promise<boolean>;
  removeAll(userId: string): Promise<void>;
}
