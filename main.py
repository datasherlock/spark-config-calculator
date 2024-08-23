from elements.executor import SparkExecutorConfig
from elements.node import NodeConfig
from utils.utils import set_page_header_format, recommendations, display_utilisation_scorecard, \
    job_submission_display_tabs, memory_breakdown_guidance, set_footer, revised_recommendations
import streamlit as st
import math

def main():
    set_page_header_format()

    left, middle, right = st.columns([0.3, 0.5, 0.2])
    left_container = left.container(border=True)
    right_container = right.container(border=True)
    middle_container = middle.container(border=True)

    with left_container:
        cluster, node, executor = st.tabs(["Cluster Configuration", "Node Configuration", "Executor Configuration"])

        # Unified configuration
        executor_obj = SparkExecutorConfig(cluster, node, executor)
        executor_obj.configure_cluster()  # Configures cluster settings
        executor_obj.configure_node()  # Configures node settings
        executor_obj.configure_executor()  # Configures executor settings

    st.markdown("""---""")

    with middle_container:
        if executor_obj.capacity_scheduler == "Default Resource Calculator":
            results, revised = st.tabs(["Recommended configurations", "Revised Configurations"])

            # Recommendations with default configurations
            storage_memory, execution_memory, user_memory, total_memory_utilised, total_cores_utilised, total_physical_cores, df = recommendations(
                executor_obj.num_workers, executor_obj.cores_per_node, executor_obj.reserve_core, executor_obj.total_yarn_memory_mb,
                executor_obj.spark_executor_cores, executor_obj.spark_executor_memory_overhead_percent,
                executor_obj.spark_memory_fraction, executor_obj.spark_memory_storage_fraction,
                executor_obj.spark_offheap_memory, executor_obj.spark_submit_deploy_mode,
                executor_obj.num_executors_per_node, executor_obj.spark_onheap_memory,
                executor_obj.spark_num_executors, results, executor_obj.spark_dynamicallocation_enabled,
                executor_obj.cluster_name, executor_obj.region,
                executor_obj.yarn_scheduler_minimum_allocation_mb)

            with results:
                submit_job_button = display_utilisation_scorecard(executor_obj.total_yarn_memory_mb, total_memory_utilised,
                                                                  total_cores_utilised, total_physical_cores,
                                                                  key="default")
                if submit_job_button:
                    job_submission_display_tabs(df, executor_obj.cluster_name, executor_obj.region)

                memory_breakdown = st.expander("View On-Heap Memory Breakdown")
                memory_breakdown_guidance(executor_obj.total_yarn_memory_mb, memory_breakdown, storage_memory,
                                          execution_memory,
                                          user_memory, total_memory_utilised, total_cores_utilised,
                                          total_physical_cores)
                st.write(df)

            with revised:
                try:
                    rev_storage_memory, rev_execution_memory, rev_user_memory, rev_total_memory_utilised, rev_total_cores_utilised, rev_total_physical_cores, df_revised, revised_spark_executor_memory, revised_num_executors = revised_recommendations(
                        executor_obj.num_workers, executor_obj.capacity_scheduler, executor_obj.reserve_core,
                        executor_obj.cores_per_node, executor_obj.yarn_memory_mb, executor_obj.total_yarn_memory_mb,
                        executor_obj.spark_executor_cores, executor_obj.spark_executor_memory_overhead_percent,
                        executor_obj.spark_memory_fraction, executor_obj.spark_memory_storage_fraction,
                        executor_obj.spark_offheap_memory, executor_obj.spark_submit_deploy_mode,
                        executor_obj.spark_onheap_memory, revised, total_physical_cores,
                        executor_obj.spark_dynamicallocation_enabled, executor_obj.cluster_name, executor_obj.region,
                        executor_obj.yarn_scheduler_minimum_allocation_mb)

                    submit_job_button_revised = display_utilisation_scorecard(executor_obj.total_yarn_memory_mb,
                                                                              rev_total_memory_utilised,
                                                                              rev_total_cores_utilised,
                                                                              rev_total_physical_cores, key="revised")

                    if submit_job_button_revised:
                        job_submission_display_tabs(df_revised, executor_obj.cluster_name, executor_obj.region)

                    revised_memory_breakdown = st.expander("View On-Heap Memory Breakdown")
                    memory_breakdown_guidance(executor_obj.total_yarn_memory_mb, revised_memory_breakdown,
                                              rev_storage_memory,
                                              rev_execution_memory, rev_user_memory, rev_total_memory_utilised,
                                              rev_total_cores_utilised, rev_total_physical_cores)

                    st.write(df_revised)

                except TypeError:
                    pass
        else:
            results, _ = st.tabs(["Recommended configurations", " "])

            storage_memory, execution_memory, user_memory, total_memory_utilised, total_cores_utilised, total_physical_cores, df = recommendations(
                executor_obj.num_workers, executor_obj.cores_per_node, executor_obj.reserve_core, executor_obj.total_yarn_memory_mb,
                executor_obj.spark_executor_cores, executor_obj.spark_executor_memory_overhead_percent,
                executor_obj.spark_memory_fraction, executor_obj.spark_memory_storage_fraction,
                executor_obj.spark_offheap_memory, executor_obj.spark_submit_deploy_mode,
                executor_obj.num_executors_per_node, executor_obj.spark_onheap_memory,
                executor_obj.spark_num_executors, results, executor_obj.spark_dynamicallocation_enabled,
                executor_obj.cluster_name, executor_obj.region,
                executor_obj.yarn_scheduler_minimum_allocation_mb)

            submit_job_button = display_utilisation_scorecard(executor_obj.total_yarn_memory_mb, total_memory_utilised,
                                                              total_cores_utilised, total_physical_cores, key="default")
            if submit_job_button:
                job_submission_display_tabs(df, executor_obj.cluster_name, executor_obj.region)

            memory_breakdown = st.expander("View On-Heap Memory Breakdown")
            memory_breakdown_guidance(executor_obj.total_yarn_memory_mb, memory_breakdown, storage_memory, execution_memory,
                                      user_memory, total_memory_utilised, total_cores_utilised, total_physical_cores)
            st.write(df)

        recommendation_notes = st.container(border=True)
        if executor_obj.capacity_scheduler == "Default Resource Calculator":
            recommendation_notes.markdown("""
                - These configurations ensure that all the memory is used for executors with the assumption that each executor will consume the requested cores. 
                - But since you are using `DefaultResourceCalculator`, the container allocation can be done using memory alone leaving CPU sharing to be managed by the OS.
                - You can reduce the `spark.executor.memory` to a smaller value that's more suited to your workload and run another applications concurrently.
                - This way, Yarn will schedule more executors requested by the next application as long as there is memory available.
                - Click the revised configurations tab above to tune the executor memory and see the revised configurations based on different values of `spark.executor.memory`.
            """)

    with right_container:
        st.subheader("Is that enough?")
        input_data_size = st.number_input("What is the total size of the data you are going to process in GiB?")
        if_joins = st.radio("Do you have any complex joins or aggregations that result in shuffling?",
                            options=["Yes", "No"])
        if_cache = st.radio("Are you caching or persisting data?", options=["Yes", "No"])
        if_others = st.radio("Does your job have multiple reshuffling operations or is very complex overall?",
                             options=["Yes", "No"])

        if_join_factor = 1.2 if if_joins == "Yes" else 0
        if_cache_factor = 0.4 if if_cache == "Yes" else 0
        if_others_factor = 0.4 if if_others == "Yes" else 0
        complexity_factor = if_join_factor + if_cache_factor + if_others_factor + 1

        try:
            if executor_obj.spark_onheap_memory != revised_spark_executor_memory:
                exp_num_executors = revised_num_executors
                exp_spark_executor_memory = revised_spark_executor_memory
            else:
                exp_num_executors = executor_obj.spark_num_executors
                exp_spark_executor_memory = executor_obj.spark_onheap_memory
        except:
            exp_num_executors = executor_obj.spark_num_executors
            exp_spark_executor_memory = executor_obj.spark_onheap_memory

        if math.ceil((input_data_size / exp_num_executors) * complexity_factor * (
                1 + executor_obj.spark_executor_memory_overhead_percent)) * 1024 > exp_spark_executor_memory:
            st.warning(f"""
            You are working with insufficient cluster capacity and run the risk of poor performance because of high disk IO
            or job failures due to frequent OOMs. Try switching to Default Resource Calculator and increase the executor memory
            where possible. 
            """)
        else:
            st.info(f"""Your cluster size is sufficient""")

        st.markdown(f"""
        ##### Details

        1. **Executor Configuration**:
           - You have **{exp_num_executors} executors**.
           - Each executor is configured with **{executor_obj.spark_executor_cores} cores**.

        2. **Input Data Distribution**:
           - The total input data volume is **{input_data_size} GiB**.
           - Each executor will process approximately **{input_data_size / exp_num_executors:.2f} GiB**, assuming a balanced distribution of data.

        3. **Complexity and Memory Requirements**:
           - The **complexity factor** influences additional memory usage. Considering this, each executor will handle approximately **{(input_data_size / exp_num_executors) * complexity_factor:.2f} GiB**.
           - Including the **overhead factor** of **{executor_obj.spark_executor_memory_overhead_percent}%**, you will need approximately **{math.ceil((input_data_size / exp_num_executors) * complexity_factor * (1 + executor_obj.spark_executor_memory_overhead_percent))} GiB** of memory per executor.

        4. **Partitioning Strategy**:
           - You can work with **{exp_num_executors * executor_obj.spark_executor_cores} partitions** at a minimum.
           - Based on [Spark's best practices](https://spark.apache.org/docs/latest/rdd-programming-guide.html#parallelized-collections), it is recommended to target **2-4 partitions per core**.
           - This means you could optimize for up to **{exp_num_executors * executor_obj.spark_executor_cores * 4} partitions**, depending on CPU utilization.
           - Multiple partitions per core help ensure that each core remains busy, reducing idle time and improving overall resource utilization.
        """)

    set_footer()


if __name__ == "__main__":
    main()
