import React from 'react';

const EYE = /^[RL]: /;

/** Text from `measurementText`, with the measurements that `other` does not have in bold. */
export function ChangedValue({ value, other }: { value: string; other: string }) {
  const others = other.split('\n');
  return (
    <>
      {value.split('\n').map((line, row) => {
        const eye = EYE.exec(line)?.[0] ?? '';
        const known = new Set((eye ? others.filter(item => item.startsWith(eye)).map(item => item.slice(eye.length)) : others.filter(item => !EYE.test(item)))
          .flatMap(item => item.split(', ')));
        const parts = line.slice(eye.length).split(', ');
        const comparable = parts.some(part => known.has(part));
        return (
          <React.Fragment key={row}>
            {row > 0 && '\n'}{eye}
            {parts.map((part, index) => <React.Fragment key={index}>{index > 0 && ', '}{comparable && !known.has(part) ? <strong>{part}</strong> : part}</React.Fragment>)}
          </React.Fragment>
        );
      })}
    </>
  );
}
