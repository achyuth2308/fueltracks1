import React from 'react';
import SearchableSelect from '../ui/SearchableSelect';

/**
 * Shared searchable vehicle selector for compliance, trips, drivers, and P&L forms/filters.
 */
export default function VehicleSelect({
  vehicles = [],
  value = '',
  onChange = () => {},
  placeholder = 'Select Vehicle *',
  className = '',
  style = {},
  triggerStyle = {},
}) {
  const options = vehicles.map((v) => {
    const id = v.vehicle_id ?? v.id;
    return {
      value: id,
      label: v.plate || v.vehicle_number || v.name || id,
    };
  });

  return (
    <SearchableSelect
      value={value}
      onChange={onChange}
      options={options}
      placeholder={placeholder}
      searchPlaceholder="Search vehicle..."
      emptyMessage="No matching vehicles"
      usePortal={true}
      listMaxHeight="320px"
      searchIconSize={16}
      searchBoxStyle={{ padding: '8px 12px', gap: '8px', borderRadius: '8px' }}
      searchInputStyle={{ fontSize: '14px' }}
      className={className}
      style={style}
      triggerStyle={{
        padding: '8px 12px',
        fontSize: '14px',
        borderRadius: '8px',
        color: value ? '#0F172A' : '#64748B',
        ...triggerStyle,
      }}
    />
  );
}
