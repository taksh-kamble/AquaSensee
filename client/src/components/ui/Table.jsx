export default function Table({
  columns,
  children,
  variant = 'standard',
  minWidthClass = 'min-w-[640px]',
  emptyMessage = 'No records available.',
  isEmpty = false,
  loading = false,
}) {
  return (
    <div
      data-component-id={`table-${variant}`}
      data-component-type="table"
      data-component-variant={variant}
      className="w-full overflow-x-auto bg-light-surface-container-lowest border border-light-outline-variant rounded-lg shadow-sm"
    >
      <table className={`w-full text-left border-collapse ${minWidthClass}`}>
        <thead>
          <tr className="border-b border-light-outline-variant bg-light-surface-container-low">
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={`px-5 py-3.5 text-light-on-surface-variant ${
                  col.align === 'right' ? 'text-right' : ''
                } ${col.className || ''}`}
              >
                <span className="font-label text-label-md uppercase tracking-wider">
                  {col.label}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-light-outline-variant">
          {loading ? (
            <tr>
              <td
                colSpan={columns.length}
                className="px-5 py-8 text-center font-body text-body-sm text-light-on-surface-variant"
              >
                Loading records...
              </td>
            </tr>
          ) : isEmpty ? (
            <tr>
              <td
                colSpan={columns.length}
                className="px-5 py-8 text-center font-body text-body-sm text-light-on-surface-variant"
              >
                {emptyMessage}
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
    </div>
  );
}
