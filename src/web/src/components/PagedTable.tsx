import { Pager, useClientPage } from './Pager';
import { Table, type TableProps } from './Table';

/** A table of rows already in memory, 50 per page by default, with the pager under it. */
export function PagedTable<T>({ tableId, resetKey, ...props }: TableProps<T> & { tableId: string; resetKey?: string }) {
  const page = useClientPage(props.rows, tableId, resetKey);
  return (
    <>
      <Table {...props} rows={page.rows} />
      <Pager total={page.total} paging={page.paging} label={props.caption} />
    </>
  );
}
