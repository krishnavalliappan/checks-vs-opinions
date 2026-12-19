Fixes #15781.
Closes #15881.

This fixes an issue where calling `bindCLIShortcuts()` multiple times would create duplicate readline instances and lose custom shortcuts from previous calls. This is useful for plugins adding their own shortcuts while Vite CLI continues to print the help message.

Now when you bind shortcuts multiple times, they are properly merged, with new custom shortcuts taking priority:

```ts
server.bindCLIShortcuts({
  customShortcuts: [
    { key: 's', description: 'My shortcut', action: () => console.log('foo') },
    { key: 'g', description: 'Greeting', action: () => console.log('Hello World') },
  ]
});

// The "enter + g" shortcut will remain available after binding
server.bindCLIShortcuts({
  customShortcuts: [
    // This overrides the previous "enter + s" shortcut
    { key: 's', description: 'my updated shortcut', action: () => console.log('foobar') },
  ]
});
```

This works for both dev and preview server.
