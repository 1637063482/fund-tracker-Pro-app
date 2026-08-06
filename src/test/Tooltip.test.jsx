// Tooltip 外层布局回归测试：支持特定触发器跟随同一 flex 行拉伸
import React from 'react';
import { render } from '@testing-library/react';
import { Tooltip } from '../components/UI/Tooltip';

describe('Tooltip trigger layout', () => {
  it('forwards a layout class to the trigger wrapper', () => {
    const { container } = render(
      <Tooltip content="提示" className="self-stretch">
        <button type="button">操作</button>
      </Tooltip>,
    );

    expect(container.firstChild).toHaveClass('inline-flex', 'self-stretch');
  });
});
