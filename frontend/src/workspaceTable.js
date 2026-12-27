import {ref, computed} from "vue";
import {useVueTable,getCoreRowModel,getFilteredRowModel,getSortedRowModel} from "@tanstack/vue-table";

const collator = new Intl.Collator("zh-CN",{numeric:true,sensitivity:"base"});

// Only full client collections may be sorted locally. Logs keep their server cursor.
export function useWorkspaceTable(data, fields, initial, extraText=()=>"") {
  const query=ref("");
  const sorting=ref(initial?[{id:initial,desc:true}]:[]);
  const table=useVueTable({
    data,enableSortingRemoval:false,
    columns:Object.entries(fields).map(([key,header])=>({
      accessorKey:key, header, sortDescFirst:false,
      sortingFn:(a,b,id)=>collator.compare(a.getValue(id),b.getValue(id))
    })),
    state:{get sorting(){return sorting.value;},get globalFilter(){return query.value.trim().toLowerCase();}},
    onSortingChange:next=>{sorting.value=typeof next==="function"?next(sorting.value):next;},
    globalFilterFn:(row,id,term)=>(row.getValue(id)+" "+extraText(row.original)).toLowerCase().includes(term),
    getCoreRowModel:getCoreRowModel(),getFilteredRowModel:getFilteredRowModel(),getSortedRowModel:getSortedRowModel()
  });
  const rows=computed(()=>table.getRowModel().rows.map(row=>row.original));
  const columns=table.getAllLeafColumns();
  const order=column=>({asc:"ascending",desc:"descending"}[column.getIsSorted()]||"none");
  return {rows,columns,order,query};
}
