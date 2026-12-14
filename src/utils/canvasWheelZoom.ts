import { useCallback, type MouseEvent as ReactMouseEvent, type WheelEvent } from 'react';
import { useReactFlow, useReactFlowStoreApi } from '@xyflow/react';

/**
 * Returns a double-click handler for card titles that animates the canvas
 * to fit the card cleanly within 300 ms.
 */
export function useZoomToCard(nodeId: string) {
  const { fitView } = useReactFlow();

  return useCallback(
    (event?: ReactMouseEvent<HTMLElement>) => {
      event?.stopPropagation();
      void fitView({
        nodes: [{ id: nodeId }],
        duration: 300,
        padding: 0.14,
      });
    },
    [fitView, nodeId]
  );
}

/**
 * Handles Ctrl + mouse wheel (and trackpad pinch) inside React Flow nodes so
 * canvas zoom continues to work cleanly even when the pointer is over a `.nowheel`
 * scrollable container or `<textarea>`. Zooms around the pointer cursor position.
 */
export function useNodeCtrlWheelZoom() {
  const { getViewport, setViewport } = useReactFlow();
  const { optionsStore } = useReactFlowStoreApi();

  return useCallback(
    (event: WheelEvent<HTMLElement>) => {
      if (!event.ctrlKey) return;
      if (!event.defaultPrevented && event.cancelable) {
        event.preventDefault();
      }
      event.stopPropagation();

      const { minZoom, maxZoom, domNode } = optionsStore.getState();
      const vp = getViewport();
      const deltaNormalize =
        event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
      const factor = Math.pow(2, -event.deltaY * deltaNormalize * 2);
      const nextZoom = Math.min(maxZoom, Math.max(minZoom, vp.zoom * factor));
      if (Math.abs(nextZoom - vp.zoom) < 1e-6) return;

      const container =
        domNode ?? (event.currentTarget.closest('.react-flow') as HTMLElement | null);
      if (!container) {
        void setViewport({ ...vp, zoom: nextZoom });
        return;
      }

      const rect = container.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const flowX = (px - vp.x) / vp.zoom;
      const flowY = (py - vp.y) / vp.zoom;

      void setViewport({
        x: px - flowX * nextZoom,
        y: py - flowY * nextZoom,
        zoom: nextZoom,
      });
    },
    [getViewport, optionsStore, setViewport]
  );
}
