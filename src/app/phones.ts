/** pnpm phone add <name> | remove <name> | list */
import crypto from 'crypto';
import { loadPhones, passwordHash, savePhones } from './state';

// No 0/o, 1/l/i: the password may have to be typed by hand.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function newPassword(): string {
  const groups = Array.from({ length: 6 }, () =>
    Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join(''));
  return groups.join('-');
}

const [command, ...words] = process.argv.slice(2);
const name = words.join(' ').trim();
const phones = loadPhones();
const others = phones.filter(phone => phone.name !== name);

if (command === 'add' && name) {
  const password = newPassword();
  savePhones([...others, { name, passwordHash: passwordHash(password) }]);
  console.log(`Password for "${name}" (shown only now): ${password}`);
  if (others.length < phones.length) console.log('The old password of this phone no longer works.');
} else if (command === 'remove' && name) {
  if (others.length === phones.length) {
    console.error(`No phone is called "${name}"`);
    process.exit(1);
  }
  savePhones(others);
  console.log(`"${name}" is signed out and its password no longer works.`);
} else if (command === 'list') {
  console.log(phones.map(phone => phone.name).join('\n') || 'No phones yet');
} else {
  console.error('Usage: pnpm phone add <name> | remove <name> | list');
  process.exit(1);
}
