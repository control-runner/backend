import {
  MAX_PROFILES,
  type Profile,
  type ProfileRepository,
  type SaveResult,
} from '../domain/profile.js';

export async function saveProfile(
  repository: ProfileRepository,
  userId: string,
  profile: Profile,
): Promise<SaveResult> {
  if (profile.version > 0) return repository.update(userId, profile);

  if ((await repository.count(userId)) >= MAX_PROFILES) {
    return { status: 'limit' };
  }
  return repository.create(userId, profile);
}
