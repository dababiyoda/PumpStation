// Offline mirror only. Never use the presence of an NFT here as permission
// to enter an event or collect payment. Each new VM starts with no history.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createCustomCommon, Mainnet } from '@ethereumjs/common';
import { createAddressFromString } from '@ethereumjs/util';
import { createVM } from '@ethereumjs/vm';
import { Interface, getBytes, id, toBeHex } from 'ethers';
import solc from 'solc';
import { verifyReceipt } from '../lib/store.mjs';

let contracts;
function compile() {
  if (contracts) return contracts;
  const name = 'LocalPass.sol';
  const input = {
    language: 'Solidity',
    sources: { [name]: { content: readFileSync(new URL(name, import.meta.url), 'utf8') } },
    settings: {
      evmVersion: 'prague',
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  };
  const result = JSON.parse(
    solc.compile(JSON.stringify(input), {
      import(path) {
        if (!/^@openzeppelin\/contracts\/[A-Za-z0-9_/-]+\.sol$/.test(path))
          return { error: 'Unexpected import' };
        return { contents: readFileSync(new URL('node_modules/' + path, import.meta.url), 'utf8') };
      },
    })
  );
  const errors = result.errors?.filter((e) => e.severity === 'error');
  if (errors?.length) throw Error(errors.map((e) => e.formattedMessage).join('\n'));
  contracts = result.contracts[name];
  return contracts;
}

// These are deterministic local caller labels, with no associated keys.
const issuer = id('PumpStation.lab.issuer').slice(0, 42);
export const account = (label) => id('PumpStation.lab.role.' + label).slice(0, 42);

// Test harness only. Each fixture owns a fresh, isolated in-memory EVM.
// runCall sets the synthetic caller directly. It never signs a transaction.
export async function fixture(name, args) {
  const artifact = compile()[name];
  const abi = new Interface(artifact.abi);
  const common = createCustomCommon({ chainId: 31337 }, Mainnet, { hardfork: 'prague' });
  const vm = await createVM({ common });
  const block = {
    header: {
      number: 1n,
      timestamp: 0n,
      coinbase: createAddressFromString(issuer),
      difficulty: 0n,
      prevRandao: new Uint8Array(32),
      gasLimit: 30_000_000n,
      getBlobGasPrice: () => undefined,
    },
  };
  let to;
  async function run(from, data, isStatic = false) {
    const { createdAddress, execResult } = await vm.evm.runCall({
      block,
      to,
      caller: createAddressFromString(from),
      data: getBytes(data),
      isStatic,
    });
    if (execResult.exceptionError) throw Error('EVM ' + execResult.exceptionError.error);
    to ??= createdAddress;
    return execResult.returnValue;
  }
  await run(issuer, '0x' + artifact.evm.bytecode.object + abi.encodeDeploy(args).slice(2));
  if (!to) throw Error('EVM fixture unavailable');
  return async (method, values = [], caller = issuer, seconds = 0) => {
    if (!Number.isSafeInteger(seconds) || seconds < 0) throw Error('Invalid lab time');
    block.header.timestamp += BigInt(seconds);
    const read = abi.getFunction(method).constant;
    const output = await run(caller, abi.encodeFunctionData(method, values), read);
    return abi.decodeFunctionResult(method, output);
  };
}

export async function createLab(fingerprint) {
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw Error('Expected a pinned SHA-256 fingerprint');
  const call = await fixture('LocalPass', ['0x' + fingerprint]);
  let pending = Promise.resolve();
  return {
    ingest(receipt) {
      const value = structuredClone(receipt);
      const result = pending.then(() => mirror(value));
      pending = result.catch(() => {});
      return result;
    },
  };

  // Verify the signature before translating the event. Keep each mirror
  // operation indivisible, including both readbacks from the VM.
  async function mirror(receipt) {
    if (!verifyReceipt(receipt, fingerprint)) throw Error('Untrusted receipt');
    const { type, ref, actor, subject, amount, version, signature } = receipt;
    const work = type === 'gig.approve';
    const use = type === 'event.checkin';
    if (
      (!work && !use && type !== 'event.buy') ||
      !subject ||
      !amount ||
      (work
        ? subject === actor || !/^g[1-9]\d*$/.test(ref)
        : subject !== actor || !/^e[1-9]\d*-pass-[1-9]\d*$/.test(ref))
    ) {
      throw Error('Ineligible receipt');
    }
    const fields = [id(ref), account(subject), amount, version, id(signature)];
    const [token] = use ? await call('consume', fields) : await call('issue', [!work, ...fields]);
    const record = await call('records', [token]);
    const owner = use ? null : (await call('ownerOf', [token]))[0].toLowerCase();
    return {
      mode: 'local-vm',
      token: toBeHex(token, 32),
      owner,
      status: use ? 'consumed' : 'issued',
      issued: record.issued,
      consumed: record.consumed,
    };
  }
}

// Historical replay for a single credential. The caller supplies a pin
// obtained independently and should select the latest check-in from its store.
// This returns no wallet or authorization, even for an unconsumed mirror.
export async function attest(pin, receipt, checkin = undefined) {
  if (!verifyReceipt(receipt, pin) || (checkin !== undefined && !verifyReceipt(checkin, pin)))
    throw Error('Untrusted receipt');
  if (!['gig.approve', 'event.buy'].includes(receipt.type)) throw Error('Expected issuance');
  if (
    checkin !== undefined &&
    (receipt.type !== 'event.buy' ||
      checkin.type !== 'event.checkin' ||
      receipt.ref !== checkin.ref ||
      receipt.amount !== checkin.amount ||
      checkin.version <= receipt.version ||
      checkin.actor === receipt.actor)
  ) {
    throw Error('Check-in mismatch');
  }
  const rows = structuredClone(checkin === undefined ? [receipt] : [receipt, checkin]);
  const lab = await createLab(pin);
  let mirror;
  for (const row of rows) mirror = await lab.ingest(row);
  return {
    mode: mirror.mode,
    tokenId: mirror.token,
    owner: mirror.owner,
    status: mirror.status,
    proof: { chainId: 31337, issued: mirror.issued, consumed: checkin ? mirror.consumed : null },
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [pin, ...paths] = process.argv.slice(2);
    if (paths.length < 1 || paths.length > 2)
      throw Error('Usage: node lab.mjs PIN receipt.json [checkin.json]');
    const receipts = paths.map((path) => JSON.parse(readFileSync(path, 'utf8')));
    console.log(JSON.stringify(await attest(pin, ...receipts), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
