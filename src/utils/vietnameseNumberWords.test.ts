import test from 'node:test';
import assert from 'node:assert/strict';
import { numberToVietnameseWords } from './vietnameseNumberWords';

test('numberToVietnameseWords formats standard Nikkoh contract amounts accurately', () => {
  assert.equal(
    numberToVietnameseWords(132_825_000),
    'Một trăm ba mươi hai triệu tám trăm hai mươi lăm nghìn đồng chẵn'
  );
  assert.equal(
    numberToVietnameseWords(79_695_000),
    'Bảy mươi chín triệu sáu trăm chín mươi lăm nghìn đồng chẵn'
  );
  assert.equal(numberToVietnameseWords(0), 'Không đồng chẵn');
  assert.equal(numberToVietnameseWords(1_000_000_000), 'Một tỷ đồng chẵn');
});

test('numberToVietnameseWords handles mốt, tư, lăm, linh rules properly', () => {
  assert.equal(numberToVietnameseWords(105), 'Một trăm linh năm đồng chẵn');
  assert.equal(numberToVietnameseWords(21), 'Hai mươi mốt đồng chẵn');
  assert.equal(numberToVietnameseWords(24), 'Hai mươi tư đồng chẵn');
  assert.equal(numberToVietnameseWords(15), 'Mười lăm đồng chẵn');
  assert.equal(
    numberToVietnameseWords(1_005_021_000),
    'Một tỷ không trăm linh năm triệu không trăm hai mươi mốt nghìn đồng chẵn'
  );
});
