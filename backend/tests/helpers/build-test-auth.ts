import { AuthService } from '../../src/modules/auth/auth.service';
import { PasswordResetService } from '../../src/modules/auth/password-reset.service';
import { TokenService, type TokenSettings } from '../../src/modules/auth/token.service';
import { PasswordService } from '../../src/utils/password';
import { FakeAuthRepository } from './fake-auth-repository';
import { FakeMailService } from './fake-mail-service';
import { FakePasswordResetRepository } from './fake-password-reset-repository';
import { FakeLoginAttemptTracker, FakeRefreshTokenStore } from './fake-token-stores';

export const TEST_TOKEN_SETTINGS: TokenSettings = {
  // Route tests sign synthetic actors directly. Only the isolated integration suite uses SQL/Redis.
  resolveAccess: async (claims) => claims,
  accessSecret: 'test_access_secret_at_least_32_characters_long',
  refreshSecret: 'test_refresh_secret_at_least_32_characters_long',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 604_800,
  issuer: 'mikey-bus-system',
  audience: 'mikey-client',
};

export interface TestAuthContext {
  repository: FakeAuthRepository;
  refreshTokenStore: FakeRefreshTokenStore;
  loginAttemptTracker: FakeLoginAttemptTracker;
  tokenService: TokenService;
  passwordService: PasswordService;
  authService: AuthService;
  passwordResetRepository: FakePasswordResetRepository;
  mailer: FakeMailService;
  passwordResetService: PasswordResetService;
}

export function buildTestAuth(): TestAuthContext {
  const repository = new FakeAuthRepository();
  const refreshTokenStore = new FakeRefreshTokenStore();
  const loginAttemptTracker = new FakeLoginAttemptTracker(5);
  const tokenService = new TokenService(TEST_TOKEN_SETTINGS);
  const passwordService = new PasswordService(4);
  const passwordResetRepository = new FakePasswordResetRepository();
  const mailer = new FakeMailService();

  const authService = new AuthService({
    repository,
    refreshTokenStore,
    loginAttemptTracker,
    tokenService,
    passwordService,
    refreshTtlSeconds: TEST_TOKEN_SETTINGS.refreshTtlSeconds,
  });
  const passwordResetService = new PasswordResetService({
    authRepository: repository,
    repository: passwordResetRepository,
    refreshTokenStore,
    loginAttemptTracker,
    passwordService,
    mailer,
    otpSecret: 'test_password_reset_otp_secret_at_least_32_chars',
    otpTtlMinutes: 15,
    otpMaxAttempts: 5,
    otpResendSeconds: 60,
  });

  return {
    repository,
    refreshTokenStore,
    loginAttemptTracker,
    tokenService,
    passwordService,
    authService,
    passwordResetRepository,
    mailer,
    passwordResetService,
  };
}
