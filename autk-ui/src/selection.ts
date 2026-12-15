// Linking views: plots and maps that show the same features and should highlight the same ones.

/**
 * A channel that keeps views in step on one shared value, such as the selected feature IDs or the feature under the
 * pointer. Each view connects with a name and a function that shows a value, and publishes the changes it makes.
 *
 * - A publish reaches every connected view but its source, which already shows it. Delivery continues after
 *   subscriber errors and reports them to the publisher once delivery finishes.
 * - A publish made while views are receiving a value is ignored, preventing synchronous echo loops.
 * - Views can connect and disconnect at any time, also while receiving. Connecting under a name already in use
 *   replaces that view.
 * - All views must use the same IDs for the same features; translating between ID spaces is the app's job.
 *
 * @param options.initial The value before anything is published.
 * @param options.equals When given, a publish equal to the current value is skipped (useful for hover).
 */
export function linked<T>({ initial, equals }: { initial: T; equals?: (previous: T, next: T) => boolean }) {
  type Sink = { receive: (value: T) => void };
  const targets = new Map<PropertyKey, Sink>();
  let value = initial;
  let delivering = false;

  /**
   * Add a view. It receives the current value right away, so a view created late (a pane opened in split view)
   * catches up, unless `replay` is false. Returns the function that removes it.
   */
  function connect(id: PropertyKey, receive: Sink['receive'], { replay = true } = {}) {
    const sink = { receive };
    targets.set(id, sink);
    const disconnect = () => {
      if (targets.get(id) === sink) targets.delete(id);
    };
    if (replay) {
      const alreadyDelivering = delivering;
      delivering = true;
      try {
        receive(value);
      } catch (error) {
        disconnect();
        throw error;
      } finally {
        delivering = alreadyDelivering;
      }
    }
    return disconnect;
  }

  return {
    /** The last value published (or the initial one). */
    get value() {
      return value;
    },
    connect,
    /** Share a value, made by the view named `source` (or by none, such as a Clear button: then every view gets it). */
    publish(next: T, source?: PropertyKey) {
      if (delivering || equals?.(value, next)) return;
      value = next;
      delivering = true;
      const errors: unknown[] = [];
      try {
        // A callback can detach a view or connect a replacement that gets an immediate replay.
        for (const [id, sink] of [...targets]) {
          if (id === source || targets.get(id) !== sink) continue;
          try {
            sink.receive(next);
          } catch (error) {
            errors.push(error);
          }
        }
      } finally {
        delivering = false;
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, 'Linked views failed');
    },
  };
}
