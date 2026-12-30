import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCccdMrzText, parseCccdOcrText } from './cccdTextOcr.ts';

test('parseCccdOcrText reads printed CCCD front and back fields', () => {
  const parsed = parseCccdOcrText(`
CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
CĂN CƯỚC CÔNG DÂN
Số / No.: 001090123456
Họ và tên / Full name:
NGUYỄN VĂN A
Ngày sinh / Date of birth: 12/01/1990
Nơi thường trú / Place of residence:
Tổ 1, Phường Bến Nghé
Quận 1, TP Hồ Chí Minh
Ngày cấp / Date of issue: 01/01/2021
Cục Cảnh sát QLHC về TTXH
`);

  assert.equal(parsed.idNumber, '001090123456');
  assert.equal(parsed.fullName, 'NGUYỄN VĂN A');
  assert.equal(parsed.dateOfBirth, '12/01/1990');
  assert.match(parsed.permanentAddress, /Bến Nghé/);
  assert.equal(parsed.issueDate, '01/01/2021');
  assert.match(parsed.issuePlace, /Cục Cảnh sát/);
});

test('parseCccdMrzText reads ID, birth date and name from the back MRZ', () => {
  const parsed = parseCccdMrzText(`
IDVNM001090123456<<<<<<<<<<<<<<<
9001123M3001123VNM<<<<<<<<<<<4
NGUYEN<<VAN<A<<<<<<<<<<<<<<<<<
`);
  assert.equal(parsed.idNumber, '001090123456');
  assert.equal(parsed.dateOfBirth, '12/01/1990');
  assert.equal(parsed.fullName, 'NGUYEN VAN A');
});
