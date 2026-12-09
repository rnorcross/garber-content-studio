// Shops are labelled by location in the sidebar so they fit; full names are on the Sites page.
export const SHORT: Record<string, string> = {
  saginaw: 'Saginaw · State St', 'saginaw-gratiot': 'Saginaw · Gratiot', midland: 'Midland', 'bay-city': 'Bay City',
  rochester: 'Rochester, NY', 'rf-collision': 'RF Collision', 'ft-pierce': 'Ft. Pierce', 'green-cove': 'Green Cove Springs',
  group: 'Group site',
};
export const shortName = (sh: { slug: string; name: string }) => SHORT[sh.slug] ?? sh.name;
