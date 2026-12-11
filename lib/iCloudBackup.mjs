import path from 'node:path';

import iCloudJS from 'icloudjs';
import fse from 'fs-extra';
import input from 'input';

import iCloudBackupDrive from './iCloudBackupDrive.mjs';
import iCloudBackupPhotos from './iCloudBackupPhotos.mjs';

export default class iCloudBackup {

  constructor({
    username = null,
    password = null,
    filepath = null,
  }) {
    if (!filepath) {
      throw new Error('Missing Filepath');
    }

    if (filepath.startsWith('~/')) {
      filepath = path.join(process.env.HOME, filepath.slice(2));
    }

    this.filepath = path.resolve(filepath);
    this.filepathCredentials = path.join(this.filepath, '.credentials');

    this.api = new iCloudJS.default({
      username,
      password,
      saveCredentials: false,
      saveSession: true,
      useKeychain: false,
      trustDevice: true,
      authMethod: 'srp',
      dataDirectory: this.filepathCredentials,
      logger: (level, ...args) => this.log('[iCloudJS]', ...args),
    });

    this.drive = new iCloudBackupDrive({
      api: this.api,
      filepath: path.join(this.filepath, 'Drive'),
      reauthenticate: () => this.reauthenticate(),
    });

    this.photos = new iCloudBackupPhotos({
      api: this.api,
      filepath: path.join(this.filepath, 'Photos'),
      reauthenticate: () => this.reauthenticate(),
    });
  }

  log(...args) {
    console.log(`[${this.constructor.name}]`, ...args);
  }

  log(...args) {
    console.log(`[${this.constructor.name}]`, ...args);
  }

  async authenticate() {
    if (!this.authenticatePromise) {
      this.authenticatePromise = Promise.resolve().then(async () => {
        // Ensure directory exists
        await fse.ensureDir(this.filepathCredentials, { mode: 0o700 });

        // If already authenticated
        if (this.api.accountInfo) return;

        // authenticate() also reports failures through awaitReady.
        this.api.awaitReady.catch(() => {});

        // Resume before asking for credentials, without accessing the keychain.
        if (!await this.api.restoreSession()) {
          let { username, password } = this.api.options;
          if (!username) {
            if (!process.stdin.isTTY) throw new Error('No saved session. Run interactively to sign in, or provide a username and password.');
            username = await input.text('Apple ID:');
          }
          if (!password) {
            if (!process.stdin.isTTY) throw new Error('No valid saved session. Run interactively to sign in again, or provide a password.');
            password = await input.password('Password:');
          }
          await this.api.authenticate(username, password);
        }

        // Handle MFA
        if (this.api.status === 'MfaRequested') {
          if (!process.stdin.isTTY) throw new Error('2FA required. Run interactively to enter the code.');
          const mfaCode = await input.text('2FA Code:');
          await this.api.provideMfaCode(mfaCode);
        }

        // Wait for ready
        await this.api.awaitReady;

        this.log(`✅ Authenticated as ${this.api.accountInfo.dsInfo.fullName}`);
      }).finally(() => {
        delete this.authenticatePromise;
      });
    }

    await this.authenticatePromise;
  }

  async reauthenticate() {
    this.log('Re-authenticating...');
    delete this.api.accountInfo;
    await this.authenticate();
  }

  async backupAll() {
    await Promise.all([
      this.backupDrive(),
      this.backupPhotos(),
    ]);
  }

  async backupDrive() {
    await this.authenticate();
    await this.drive.createBackup();
  }

  async backupPhotos() {
    await this.authenticate();
    await this.photos.createBackup();
  }

}
