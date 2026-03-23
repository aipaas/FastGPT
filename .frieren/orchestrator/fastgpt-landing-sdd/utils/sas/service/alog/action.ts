import * as fs from 'fs';
import * as url from 'url';
import * as path from 'path';
import type { SASLog } from '../../interface';

function pathToKey(path: string): string {
  return path.replace(/[\/\\:.]/g, '_');
}

function getSASDirPath(): string {
  const currentDirPath = path.dirname(url.fileURLToPath(import.meta.url));
  return path.resolve(currentDirPath, '../..');
}

function getLogFilePath(targetPath: string) {
  return path.join(getSASDirPath(), 'alogs', `${pathToKey(targetPath)}.json`);
}

export function createLogFile(targetPath: string, initialData: any) {
  const logFilePath = getLogFilePath(targetPath);
  const logDir = path.dirname(logFilePath);
  if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
  }
  const content = JSON.stringify(initialData, null, 4);
  fs.writeFileSync(logFilePath, content, 'utf-8');
}

export function readLogFile(targetPath: string): SASLog[] {
  const logFilePath = getLogFilePath(targetPath);
  if (!fs.existsSync(logFilePath)) {
    throw new Error(`[SAS Alog] 日志文件不存在: ${logFilePath}`);
  }
  const content = fs.readFileSync(logFilePath, 'utf-8');
  return JSON.parse(content);
}

export function writeLogFile(targetPath: string, data: any): void {
  const logFilePath = getLogFilePath(targetPath);
  const content = JSON.stringify(data, null, 4);
  fs.writeFileSync(logFilePath, content, 'utf-8');
}

export function clearLogFile(targetPath: string): void {
  const logFilePath = getLogFilePath(targetPath);
  if (!fs.existsSync(logFilePath)) {
    throw new Error(`[SAS Alog] 日志文件不存在: ${logFilePath}`);
  }
  fs.writeFileSync(logFilePath, '[]', 'utf-8');
}

export function deleteLogFile(targetPath: string): void {
  const logFilePath = getLogFilePath(targetPath);
  if (!fs.existsSync(logFilePath)) {
    return;
  }
  fs.unlinkSync(logFilePath);
}

export function existsLogFile(targetPath: string): boolean {
  const logFilePath = getLogFilePath(targetPath);
  return fs.existsSync(logFilePath);
}
