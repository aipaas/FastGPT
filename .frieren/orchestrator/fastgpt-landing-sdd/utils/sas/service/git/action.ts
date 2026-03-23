import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

export function isGitInitialized(targetPath: string) {
  const gitDir = path.join(targetPath, '.git');
  return fs.existsSync(gitDir);
}

export function initializeGitRepo(targetPath: string): void {
  execSync('git init', { cwd: targetPath, stdio: 'inherit' });
}

export function getCommitInfo(targetPath: string, hash: string) {
  const output = execSync(`git log -1 --format="%H|%s" ${hash}`, {
    cwd: targetPath,
    encoding: 'utf-8'
  }).trim();
  const [fullHash, message] = output.split('|');
  return {
    hash: fullHash,
    message
  };
}

export function gitAdd(targetPath: string) {
  execSync('git add .', { cwd: targetPath, stdio: 'inherit' });
}

export function gitCommit(targetPath: string, message: string) {
  execSync(`git commit -m "${message}"`, { cwd: targetPath, stdio: 'inherit' });
  return getLatestCommitHash(targetPath);
}

export function getAllCommitHash(targetPath: string): string[] {
  const hashes = execSync('git log --reverse --format=%H', {
    cwd: targetPath,
    encoding: 'utf-8'
  }).trim();
  return hashes ? hashes.split('\n') : [];
}

export function getLatestCommitHash(targetPath: string) {
  const hash = execSync('git rev-parse HEAD', {
    cwd: targetPath,
    encoding: 'utf-8'
  }).trim();
  return hash;
}

export function gitCheckout(targetPath: string, hash: string) {
  execSync(`git checkout ${hash}`, { cwd: targetPath, stdio: 'inherit' });
}

export function gitResetSoft(targetPath: string, hash: string) {
  execSync(`git reset --soft ${hash}`, { cwd: targetPath, stdio: 'inherit' });
}
