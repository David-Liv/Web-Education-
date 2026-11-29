import { Icon } from './components';
import { ui } from './i18n';
import type { ResolvedMascotVisual } from './mascot-visual';

export function StarBeanBubble({
  visual,
  popAlignRight,
  onAction,
  onDismiss,
}: {
  visual: ResolvedMascotVisual;
  popAlignRight: boolean;
  onAction: () => void;
  onDismiss: () => void;
}) {
  if (!visual.bubbleKey) return null;
  const alignClass = popAlignRight ? 'align-right' : 'align-left';
  const alertClass = visual.mood === 'sus' || visual.mood === 'error' ? 'tone-alert' : '';
  const isWholeBubbleAction = Boolean(
    visual.actionRoute && !visual.actionEvent && !visual.actionLabelKey
  );

  if (isWholeBubbleAction) {
    return (
      <button
        type="button"
        className={`starbean-bubble is-clickable ${alignClass} ${alertClass} ${
          visual.mood === 'celebrate' ? 'tone-done' : ''
        }`}
        data-testid="starbean-bubble"
        onClick={onAction}
      >
        <span>{ui(visual.bubbleKey, visual.bubbleArgs)}</span>
        <Icon name="arrow" size={13} className="starbean-bubble-arrow" />
      </button>
    );
  }

  return (
    <div
      className={`starbean-bubble ${alignClass} ${alertClass}`}
      role="status"
      data-testid="starbean-bubble"
    >
      <span>{ui(visual.bubbleKey, visual.bubbleArgs)}</span>
      {(visual.actionRoute || visual.actionEvent) && visual.actionLabelKey && (
        <button type="button" className="starbean-bubble-link" onClick={onAction}>
          {ui(visual.actionLabelKey)}
        </button>
      )}
      {visual.actionEvent && (
        <button
          type="button"
          className="starbean-bubble-close"
          aria-label={ui('稍後再說')}
          onClick={onDismiss}
        >
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  );
}
