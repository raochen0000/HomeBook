-- 支出一级可以保存预设色，也可以保存取色器给出的 #RRGGBB。
-- 已有令牌保持不变，客户端按新色板解析；这里只放宽约束，不改历史行。

alter table public.categories drop constraint if exists categories_color_key_check;

alter table public.categories
  add constraint categories_color_key_check
  check (
    color_key is null
    or color_key ~ '^#[0-9A-Fa-f]{6}$'
    or color_key in (
      'food', 'apricot', 'coral', 'shopping', 'rose', 'entertainment',
      'plum', 'lavender', 'periwinkle', 'transit', 'sky', 'education',
      'aqua', 'mint', 'home', 'olive', 'ochre', 'amber',
      'saving', 'sand', 'medical', 'incomeGeneric', 'slate', 'social',
      'other', 'cyan'
    )
  );
