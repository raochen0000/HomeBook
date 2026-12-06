-- 分类颜色收成家族色：支出一级使用 8 个拉开距离的颜色，二级继承一级，收入共用 incomeGeneric。
-- 旧的 24 个令牌仍允许写入，已发布客户端不会因为约束变窄而无法保存；客户端读取时会折叠。
-- 已有自定义分类在这里一次性改写成所属一级的颜色。

alter table public.categories drop constraint if exists categories_color_key_check;

alter table public.categories
  add constraint categories_color_key_check
  check (
    color_key is null
    or color_key in (
      'food', 'apricot', 'coral', 'shopping', 'rose', 'entertainment',
      'plum', 'lavender', 'periwinkle', 'transit', 'sky', 'education',
      'aqua', 'mint', 'home', 'olive', 'ochre', 'amber',
      'saving', 'sand', 'medical', 'incomeGeneric', 'slate', 'social',
      'other'
    )
  );

-- 先改支出一级，再让二级复制父级。收入不论层级都共用一色。
update public.categories as category
set color_key = case category.color_key
  when 'apricot' then 'food'
  when 'amber' then 'food'
  when 'coral' then 'food'
  when 'rose' then 'shopping'
  when 'plum' then 'entertainment'
  when 'lavender' then 'entertainment'
  when 'periwinkle' then 'medical'
  when 'slate' then 'transit'
  when 'sky' then 'education'
  when 'aqua' then 'education'
  when 'mint' then 'home'
  when 'olive' then 'home'
  when 'ochre' then 'saving'
  when 'sand' then 'saving'
  when 'incomeGeneric' then 'home'
  else category.color_key
end
where not category.is_system
  and category.type = 'expense'
  and not exists (
    select 1
    from public.family_category_layout as layout
    where layout.category_id = category.id
      and layout.parent_category_id is not null
  );

update public.categories
set color_key = 'incomeGeneric'
where not is_system
  and type = 'income'
  and color_key is distinct from 'incomeGeneric';

update public.categories as child
set color_key = case
  when parent.is_system and parent.name = '餐饮' then 'food'
  when parent.is_system and parent.name = '交通' then 'transit'
  when parent.is_system and parent.name = '购物' then 'shopping'
  when parent.is_system and parent.name = '居家' then 'home'
  when parent.is_system and parent.name = '娱乐' then 'entertainment'
  when parent.is_system and parent.name = '医疗' then 'medical'
  when parent.is_system and parent.name = '教育' then 'education'
  when parent.is_system and parent.name = '人情' then 'social'
  when parent.is_system and parent.name = '其他支出' then 'other'
  when parent.name in ('储蓄·目标存入', '储蓄·目标取出') then 'saving'
  when parent.type = 'income' then 'incomeGeneric'
  else coalesce(parent.color_key, 'food')
end
from public.family_category_layout as layout
join public.categories as parent on parent.id = layout.parent_category_id
where child.id = layout.category_id
  and layout.parent_category_id is not null
  and not child.is_system
  and (parent.is_system or parent.color_key is not null);
