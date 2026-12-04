import {test} from 'node:test';import assert from 'node:assert/strict';
import {toPaise,phone,newBalance} from '../shared/model.ts';
test('amounts use exact integer paise',()=>{assert.equal(toPaise('0.01'),1);assert.equal(toPaise('1234.56'),123456);assert.equal(toPaise('1000000'),100000000);for(const v of ['0','-1','1.001','1e3','Infinity','1000001','abc'])assert.throws(()=>toPaise(v));});
test('Indian mobiles normalize and reject invalid input',()=>{assert.equal(phone('+91 98765 43210'),'9876543210');assert.throws(()=>phone('1234567890'));assert.throws(()=>phone('98765'));});
test('balances reject overpayments and fractions',()=>{assert.equal(newBalance(10000,-6000),4000);assert.throws(()=>newBalance(100,-101));assert.throws(()=>newBalance(100,0.1));});
