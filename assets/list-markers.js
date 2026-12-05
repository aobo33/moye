/* Marker syntax used by both the Markdown renderer and the Enter key. */
const MoyeListMarkers = (() => {
  const chineseDigits = '零一二三四五六七八九';
  const chineseUnits = {十:10, 百:100, 千:1000, 万:10000};
  const romanPlaces = [['M',1000], ['CM',900], ['D',500], ['CD',400], ['C',100], ['XC',90],
    ['L',50], ['XL',40], ['X',10], ['IX',9], ['V',5], ['IV',4], ['I',1]];
  const pattern = /^([ \t\u3000]*)([-+*]|\d{1,9}[.)]|(?:[A-Za-z]+|[零一二三四五六七八九十百千万]+)\.)([ \t]+)/;

  function chineseNumber(text) {
    let total = 0, group = 0, digit = 0;
    for (const ch of text) {
      if (ch === '万') { total += (group + digit) * 10000; group = digit = 0; }
      else if (chineseUnits[ch]) { group += (digit || 1) * chineseUnits[ch]; digit = 0; }
      else digit = chineseDigits.indexOf(ch);
    }
    return total + group + digit;
  }

  function chineseLabel(n) {
    if (n < 10) return chineseDigits[n];
    const [unit, value] = Object.entries(chineseUnits).reverse().find(([, value]) => n >= value);
    const leading = unit === '十' && n < 20 ? '' : chineseLabel(Math.floor(n / value));
    const rest = n % value;
    if (!rest) return leading + unit;
    let tail = chineseLabel(rest);
    if (rest >= 10 && rest < 20) tail = '一' + tail;
    return leading + unit + (rest < value / 10 ? '零' : '') + tail;
  }

  function romanLabel(n) {
    let label = '';
    for (const [symbol, value] of romanPlaces) {
      label += symbol.repeat(Math.floor(n / value));
      n %= value;
    }
    return label;
  }

  function alphaLabel(n) {
    let label = '';
    while (n > 0) {
      n--;
      label = String.fromCharCode(97 + n % 26) + label;
      n = Math.floor(n / 26);
    }
    return label;
  }

  function read(line, precedingStyle, depth = 0) {
    const match = pattern.exec(line);
    if (!match) return null;
    const [, indent, marker, space] = match;
    const label = marker.slice(0, -1);
    let value = 1;
    let style;
    if (!label) style = {'-':'disc', '+':'circle', '*':'square'}[marker];
    else if (/^\d/.test(label)) { style = 'decimal'; value = Number(label); }
    else if ((/^[IVXLCDM]+$/.test(label) && precedingStyle !== 'upper-alpha') ||
             (/^[ivxlcdm]+$/.test(label) && (precedingStyle === 'lower-roman' ||
               (precedingStyle !== 'lower-alpha' && depth % 3 === 2)))) {
      const upper = label.toUpperCase();
      style = label === upper ? 'upper-roman' : 'lower-roman';
      value = 0;
      let offset = 0;
      for (const [symbol, weight] of romanPlaces) {
        while (upper.startsWith(symbol, offset)) { value += weight; offset += symbol.length; }
      }
      if (offset !== label.length || value > 3999 || romanLabel(value) !== upper) return null;
    } else if (/^[a-z]+$|^[A-Z]+$/.test(label)) {
      style = label === label.toLowerCase() ? 'lower-alpha' : 'upper-alpha';
      // Multi-letter markers continue alphabetic lists (z, aa) without treating prose as a list.
      if (label.length > 1 && (precedingStyle !== style || label.length > 5)) return null;
      value = Array.from(label.toLowerCase()).reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 96, 0);
    } else if (chineseDigits.includes(label[0]) || chineseUnits[label[0]]) {
      style = 'chinese'; value = chineseNumber(label);
      if (value > 99999999) return null;
    } else return null;
    return {indent, marker, space, style, value, ordered: Boolean(label), length: match[0].length};
  }

  function label(item, value) {
    switch (item.style) {
      case 'decimal': return String(value).padStart(item.marker.startsWith('0') ? item.marker.length - 1 : 1, '0') + item.marker.slice(-1);
      case 'lower-roman': return romanLabel(value).toLowerCase() + '.';
      case 'upper-roman': return romanLabel(value) + '.';
      case 'lower-alpha': return alphaLabel(value) + '.';
      case 'upper-alpha': return alphaLabel(value).toUpperCase() + '.';
      case 'chinese': return chineseLabel(value) + '.';
      default: return item.marker;
    }
  }
  return {read, label, next: item => label(item, item.value + 1), hasMarker: line => pattern.test(line)};
})();
