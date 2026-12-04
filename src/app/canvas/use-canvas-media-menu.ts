/** 画布媒体菜单 hook：菜单打开时加载，关闭后仅使在途请求失效，保留上次条目。 */
import { useEffect, useMemo, useState } from 'react';
import { mediaApi } from '../../data/app-api.ts';
import {
  createMediaMenuController,
  type MediaMenuState,
} from './media-menu-controller.ts';
import { buildMediaMenuTree } from './media-menu-tree.ts';

export interface CanvasMediaMenu extends MediaMenuState {
  readonly tree: ReturnType<typeof buildMediaMenuTree>;
  readonly retry: () => void;
}

export function useCanvasMediaMenu(active: boolean): CanvasMediaMenu {
  const controller = useMemo(() => createMediaMenuController(mediaApi.list), []);
  const [state, setState] = useState<MediaMenuState>(controller.getState());

  useEffect(() => {
    const unsubscribe = controller.subscribe(() => setState(controller.getState()));
    if (active) void controller.load();
    return () => {
      unsubscribe();
      if (active) controller.invalidateRequests();
    };
  }, [active, controller]);

  useEffect(() => () => controller.dispose(), [controller]);

  return {
    ...state,
    tree: buildMediaMenuTree(state.entries),
    retry: () => void controller.load(),
  };
}
