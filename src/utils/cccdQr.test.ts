import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCccdQrPayload } from './cccdQr.ts';

test('parseCccdQrPayload reads the 7-field Vietnamese CCCD QR', () => {
  const parsed = parseCccdQrPayload(
    '001090123456|123456789|Nguyễn Văn A|12011990|Nam|Tổ 1, Phường Bến Nghé, Quận 1|01012021'
  );
  assert.ok(parsed);
  assert.equal(parsed?.idNumber, '001090123456');
  assert.equal(parsed?.fullName, 'NGUYỄN VĂN A');
  assert.equal(parsed?.dateOfBirth, '12/01/1990');
  assert.equal(parsed?.permanentAddress, 'Tổ 1, Phường Bến Nghé, Quận 1');
  assert.equal(parsed?.issueDate, '01/01/2021');
});

test('parseCccdQrPayload accepts an empty old CMND field', () => {
  const parsed = parseCccdQrPayload(
    '079099012345||Trần Thị B|15081999|Nữ|123 Lê Lợi, Quận 1|20042021'
  );
  assert.equal(parsed?.idNumber, '079099012345');
  assert.equal(parsed?.fullName, 'TRẦN THỊ B');
  assert.equal(parsed?.dateOfBirth, '15/08/1999');
  assert.equal(parsed?.issueDate, '20/04/2021');
});

test('parseCccdQrPayload rejects unrelated QR text', () => {
  assert.equal(parseCccdQrPayload('https://nikkoh.vn'), null);
  assert.equal(parseCccdQrPayload('001090123456|only-two'), null);
});
